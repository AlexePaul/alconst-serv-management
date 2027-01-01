import { Injectable } from '@nestjs/common';
import type { Prisma } from '@alconst/database';
import {
  addDays,
  formatTimeRange,
  normalizeSearch,
  searchWords,
  OPEN_TASK_STATUSES,
  type Paginated,
  type TaskDto,
  type TaskHistoryEntryDto,
  type TasksOverviewDto,
  type TaskStatus,
} from '@alconst/shared';
import { ActivityService } from '../activity/activity.service.js';
import { AppException } from '../common/app.exception.js';
import { formatDateOnly, parseDateOnly } from '../common/dates.js';
import type { AuthContext, ClientInfo } from '../common/request-context.js';
import { AppConfig } from '../config/app-config.js';
import { ClientsService } from '../clients/clients.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateTaskDto, ListTasksQuery, UpdateTaskDto } from './dto/tasks.dto.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { TaskAccessService } from './task-access.service.js';
import { assertTimeRange } from './time-range.js';
import { taskInclude, type TaskRow, toTaskDto } from './task.mapper.js';

const OPEN = [...OPEN_TASK_STATUSES];
const OVERVIEW_LIMIT = 50;
/** Deplasări finalizate pentru care nu s-a confirmat completarea fișelor. */
const MISSING_SHEETS = {
  kind: 'VISIT',
  status: 'DONE',
  sheetsCompletedAt: null,
} satisfies Prisma.TaskWhereInput;
/** În cadrul unei zile, task-urile cu oră apar primele, în ordine; cele fără oră la sfârșit. */
const BY_TIME = {
  startTime: { sort: 'asc', nulls: 'last' },
} satisfies Prisma.TaskOrderByWithRelationInput;

interface FieldChange {
  field: string;
  from: string | null;
  to: string | null;
}

const fullName = (user: { firstName: string; lastName: string } | null) =>
  user ? `${user.firstName} ${user.lastName}` : null;

/** Compară două versiuni ale unui task și descrie diferențele, pentru istoricul de modificări. */
function describeChanges(before: TaskRow, after: TaskRow): FieldChange[] {
  const changes: FieldChange[] = [];
  const compare = (field: string, from: string | null, to: string | null) => {
    if (from !== to) changes.push({ field, from, to });
  };
  compare('status', before.status, after.status);
  compare('title', before.title, after.title);
  compare('dueDate', formatDateOnly(before.dueDate), formatDateOnly(after.dueDate));
  compare(
    'time',
    formatTimeRange(before.startTime, before.endTime),
    formatTimeRange(after.startTime, after.endTime),
  );
  compare(
    'sheets',
    before.sheetsCompletedAt ? 'YES' : 'NO',
    after.sheetsCompletedAt ? 'YES' : 'NO',
  );
  compare(
    'clientConfirmed',
    before.clientConfirmedAt ? 'YES' : 'NO',
    after.clientConfirmedAt ? 'YES' : 'NO',
  );
  compare('assignee', fullName(before.assignee), fullName(after.assignee));
  compare('priority', before.priority, after.priority);
  compare('kind', before.kind, after.kind);
  compare('client', before.client?.name ?? null, after.client?.name ?? null);
  compare('location', before.location?.name ?? null, after.location?.name ?? null);
  // Textele lungi nu se copiază în jurnal; se reține doar că au fost modificate.
  if (before.description !== after.description)
    changes.push({ field: 'description', from: null, to: null });
  if (before.notes !== after.notes) changes.push({ field: 'notes', from: null, to: null });
  return changes;
}

/** Cât timp mai poate fi corectată o activitate încheiată la clientul altcuiva. */
const PAST_WORK_EDIT_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly access: TaskAccessService,
    private readonly activity: ActivityService,
    private readonly notifications: NotificationsService,
    private readonly clients: ClientsService,
  ) {}

  async list(query: ListTasksQuery, auth: AuthContext): Promise<Paginated<TaskDto>> {
    const status = query.status ?? 'open';
    const dueDate: Prisma.DateTimeFilter = {
      ...(query.from ? { gte: parseDateOnly(query.from) } : {}),
      ...(query.to ? { lte: parseDateOnly(query.to) } : {}),
    };

    const where: Prisma.TaskWhereInput = {
      AND: [
        this.access.taskScope(auth.user),
        status === 'open' ? { status: { in: OPEN } } : {},
        status === 'done' ? { status: 'DONE' } : {},
        status === 'cancelled' ? { status: 'CANCELLED' } : {},
        status === 'missing-sheets' ? MISSING_SHEETS : {},
        query.assignee === 'me' ? { assigneeId: auth.user.id } : {},
        query.assignee === 'none' ? { assigneeId: null } : {},
        query.assignee && !['me', 'none'].includes(query.assignee)
          ? { assigneeId: query.assignee }
          : {},
        query.clientId ? { clientId: query.clientId } : {},
        query.obligationId ? { obligationId: query.obligationId } : {},
        query.kind ? { kind: query.kind } : {},
        query.from || query.to ? { dueDate } : {},
        ...searchWords(query.search).map((word) => ({
          OR: [{ searchText: { contains: word } }, { client: { searchText: { contains: word } } }],
        })),
      ],
    };

    const pageSize = query.pageSize ?? 50;
    const [rows, total] = await Promise.all([
      this.prisma.db.task.findMany({
        where,
        include: taskInclude,
        // Cele finalizate: cele mai recente primele; restul: în ordinea termenelor.
        orderBy:
          status === 'done' || status === 'missing-sheets'
            ? [{ completedAt: 'desc' }]
            : [{ dueDate: 'asc' }, BY_TIME, { priority: 'desc' }, { createdAt: 'asc' }],
        skip: ((query.page ?? 1) - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.db.task.count({ where }),
    ]);
    return { items: rows.map(toTaskDto), total };
  }

  async get(id: string, auth: AuthContext): Promise<TaskDto> {
    return toTaskDto(await this.find(id, auth));
  }

  async create(dto: CreateTaskDto, auth: AuthContext, client: ClientInfo): Promise<TaskDto> {
    await this.access.assertLinks(dto, auth.user);
    assertTimeRange(dto.startTime ?? null, dto.endTime ?? null);
    const status = dto.status ?? 'TODO';
    const kind = dto.kind ?? 'GENERAL';

    const row = await this.prisma.db.task.create({
      data: {
        title: dto.title,
        description: dto.description ?? null,
        notes: dto.notes ?? null,
        kind,
        priority: dto.priority ?? 'NORMAL',
        status,
        dueDate: parseDateOnly(dto.dueDate),
        startTime: dto.startTime ?? null,
        endTime: dto.endTime ?? null,
        ...(kind === 'VISIT' && dto.sheetsCompleted
          ? { sheetsCompletedAt: new Date(), sheetsCompletedById: auth.user.id }
          : {}),
        clientId: dto.clientId ?? null,
        locationId: dto.locationId ?? null,
        assigneeId: dto.assigneeId ?? null,
        createdById: auth.user.id,
        searchText: normalizeSearch(dto.title),
        ...this.completionFields(status, auth.user.id),
      },
      include: taskInclude,
    });

    await this.activity.log({
      action: 'task.created',
      userId: auth.user.id,
      entityType: 'task',
      entityId: row.id,
      entityLabel: row.title,
      ip: client.ip,
    });
    if (row.assigneeId && row.assigneeId !== auth.user.id) {
      await this.notifications.notifyAssigned(row, row.assigneeId);
    }
    return toTaskDto(row);
  }

  async update(
    id: string,
    dto: UpdateTaskDto,
    auth: AuthContext,
    client: ClientInfo,
  ): Promise<TaskDto> {
    const before = await this.find(id, auth);
    await this.assertCoverChanges(before, dto, auth);
    await this.assertNotPastWork(before, dto, auth);

    // Schimbarea clientului invalidează punctul de lucru, dacă nu este trimis unul nou.
    const clientId = dto.clientId !== undefined ? dto.clientId : before.clientId;
    const locationId =
      dto.locationId !== undefined
        ? dto.locationId
        : clientId !== before.clientId
          ? null
          : before.locationId;
    const assigneeId = dto.assigneeId !== undefined ? dto.assigneeId : before.assigneeId;
    await this.access.assertChangedLinks(before, { clientId, locationId, assigneeId }, auth.user);

    const startTime = dto.startTime !== undefined ? dto.startTime : before.startTime;
    const endTime = dto.endTime !== undefined ? dto.endTime : before.endTime;
    assertTimeRange(startTime, endTime);
    if (dto.clientEmployeeCount !== undefined && !clientId) {
      throw AppException.validation(
        'Activitatea nu are un client pentru care să fie notat numărul.',
      );
    }

    // Confirmarea fișelor există doar pentru deplasări și se șterge dacă task-ul își schimbă tipul.
    const kind = dto.kind ?? before.kind;
    const hadSheets = before.sheetsCompletedAt !== null;
    const wantsSheets = kind === 'VISIT' && (dto.sheetsCompleted ?? hadSheets);
    const sheets =
      wantsSheets === hadSheets
        ? {}
        : wantsSheets
          ? { sheetsCompletedAt: new Date(), sheetsCompletedById: auth.user.id }
          : { sheetsCompletedAt: null, sheetsCompletedById: null };

    // Confirmarea cu clientul privește o anumită programare: dacă ziua, ora sau clientul se
    // schimbă, cade și trebuie notată din nou (în afară de cazul în care vine în aceeași cerere).
    if (dto.clientConfirmed && !clientId) {
      throw AppException.validation('Activitatea nu are un client cu care să fie confirmată.');
    }
    const rescheduled =
      clientId !== before.clientId ||
      startTime !== before.startTime ||
      endTime !== before.endTime ||
      (dto.dueDate !== undefined && dto.dueDate !== formatDateOnly(before.dueDate));
    const wasConfirmed = before.clientConfirmedAt !== null;
    const wantsConfirmed = dto.clientConfirmed ?? (wasConfirmed && !rescheduled);
    const confirmation =
      wantsConfirmed === wasConfirmed
        ? {}
        : wantsConfirmed
          ? { clientConfirmedAt: new Date(), clientConfirmedById: auth.user.id }
          : { clientConfirmedAt: null, clientConfirmedById: null };

    const status: TaskStatus = dto.status ?? before.status;
    const after = await this.prisma.db.task.update({
      where: { id },
      data: {
        ...(dto.title !== undefined
          ? { title: dto.title, searchText: normalizeSearch(dto.title) }
          : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        ...(dto.kind !== undefined ? { kind: dto.kind } : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dto.dueDate !== undefined ? { dueDate: parseDateOnly(dto.dueDate) } : {}),
        startTime,
        endTime,
        ...sheets,
        ...confirmation,
        clientId,
        locationId,
        assigneeId,
        ...(status !== before.status
          ? { status, ...this.completionFields(status, auth.user.id) }
          : {}),
      },
      include: taskInclude,
    });

    const changes = describeChanges(before, after);
    if (changes.length > 0) {
      const onlyStatus = changes.length === 1 && changes[0]?.field === 'status';
      await this.activity.log({
        action: onlyStatus ? 'task.status_changed' : 'task.updated',
        userId: auth.user.id,
        entityType: 'task',
        entityId: after.id,
        entityLabel: after.title,
        metadata: { changes: changes as unknown as Prisma.InputJsonArray },
        ip: client.ip,
      });
    }
    if (
      after.assigneeId &&
      after.assigneeId !== before.assigneeId &&
      after.assigneeId !== auth.user.id
    ) {
      await this.notifications.notifyAssigned(after, after.assigneeId);
    }
    // Cel care a fost la client confirmă sau corectează numărul de angajați.
    if (dto.clientEmployeeCount !== undefined && after.clientId) {
      await this.clients.recordEmployeeCount(
        after.clientId,
        dto.clientEmployeeCount,
        auth.user.id,
        client.ip,
        after.id,
      );
      return toTaskDto(await this.find(id, auth));
    }
    return toTaskDto(after);
  }

  /**
   * Un coleg care face doar această deplasare (clientul nu este al lui) o poate duce la capăt:
   * status, observații, fișe, confirmarea cu clientul, numărul de angajați, data și ora. Nu poate
   * schimba ce ține de client – titlul, tipul, clientul, punctul de lucru – și o poate da mai
   * departe doar înapoi unui responsabil al clientului.
   */
  /**
   * O activitate încheiată la clientul altcuiva rămâne în istoricul celui care a făcut-o, dar nu
   * mai poate fi schimbată de el după o zi: altfel un fost responsabil ar putea redeschide
   * deplasări vechi sau schimba numărul de angajați al unui client care nu mai este al lui.
   * Prima zi rămâne liberă pentru „Anulează” și pentru confirmarea fișelor.
   */
  private async assertNotPastWork(
    before: TaskRow,
    dto: UpdateTaskDto,
    auth: AuthContext,
  ): Promise<void> {
    if (before.status !== 'DONE' && before.status !== 'CANCELLED') return;
    // Observațiile și confirmarea fișelor rămân oricând la îndemână: altfel deplasarea ar rămâne
    // semnalată „fără fișe” fără ieșire. Formularul trimite toate câmpurile, deci contează ce
    // se schimbă, nu ce este trimis.
    const changes = [
      dto.status !== undefined && dto.status !== before.status,
      dto.clientEmployeeCount !== undefined,
      dto.dueDate !== undefined && dto.dueDate !== formatDateOnly(before.dueDate),
      dto.startTime !== undefined && dto.startTime !== before.startTime,
      dto.endTime !== undefined && dto.endTime !== before.endTime,
      dto.assigneeId !== undefined && dto.assigneeId !== before.assigneeId,
      dto.clientConfirmed !== undefined &&
        dto.clientConfirmed !== (before.clientConfirmedAt !== null),
      dto.sheetsCompleted === false && before.sheetsCompletedAt !== null,
    ];
    if (!changes.some(Boolean)) return;
    if (!before.clientId || (await this.access.ownsClient(before.clientId, auth.user))) return;
    const closedAt = before.completedAt ?? before.updatedAt;
    if (Date.now() - closedAt.getTime() > PAST_WORK_EDIT_MS) {
      throw AppException.forbidden(
        'Activitatea este încheiată, iar clientul nu este al tău. O poate modifica responsabilul clientului.',
      );
    }
  }

  private async assertCoverChanges(
    before: TaskRow,
    dto: UpdateTaskDto,
    auth: AuthContext,
  ): Promise<void> {
    if (!before.clientId || (await this.access.ownsClient(before.clientId, auth.user))) return;
    const changes = [
      dto.title !== undefined && dto.title !== before.title,
      dto.description !== undefined && dto.description !== before.description,
      dto.kind !== undefined && dto.kind !== before.kind,
      dto.priority !== undefined && dto.priority !== before.priority,
      dto.clientId !== undefined && dto.clientId !== before.clientId,
      dto.locationId !== undefined && dto.locationId !== before.locationId,
    ];
    if (changes.some(Boolean)) {
      throw AppException.forbidden(
        'Clientul nu este al tău: poți marca activitatea ca făcută, schimba data și ora și scrie observații, dar restul îl modifică responsabilul clientului.',
      );
    }
    if (dto.assigneeId !== undefined && dto.assigneeId !== before.assigneeId) {
      const responsible = dto.assigneeId
        ? await this.prisma.db.clientAssignment.count({
            where: { clientId: before.clientId, userId: dto.assigneeId },
          })
        : 0;
      if (responsible === 0) {
        throw AppException.forbidden(
          'Activitatea poate fi dată înapoi doar unui responsabil al clientului.',
        );
      }
    }
  }

  /**
   * Ștergerea există doar pentru corectarea greșelilor: un task creat manual și încă neînceput.
   *  - task-urile generate dintr-o obligație se anulează – dacă ar fi șterse, următoarea generare
   *    le-ar crea din nou;
   *  - task-urile începute, finalizate sau anulate rămân în evidență, ca istoric al activității.
   */
  async remove(id: string, auth: AuthContext, client: ClientInfo): Promise<void> {
    const existing = await this.find(id, auth);
    if (existing.obligationId) {
      throw AppException.validation(
        'O activitate care se repetă nu poate fi ștearsă din listă. Marcheaz-o ca anulată.',
      );
    }
    if (existing.status !== 'TODO') {
      throw AppException.validation(
        'Doar activitățile neîncepute pot fi șterse. Celelalte rămân în evidență; dacă nu mai este necesară, marcheaz-o ca anulată.',
      );
    }
    if (existing.clientId && !(await this.access.ownsClient(existing.clientId, auth.user))) {
      throw AppException.forbidden(
        'Activitățile unui client care nu este al tău le poate șterge doar responsabilul lui.',
      );
    }
    await this.prisma.db.task.delete({ where: { id } });
    await this.activity.log({
      action: 'task.deleted',
      userId: auth.user.id,
      entityType: 'task',
      entityId: id,
      entityLabel: existing.title,
      ip: client.ip,
    });
  }

  /**
   * Aparițiile anterioare ale aceleiași obligații care au rămas nebifate (ex. luna trecută a fost
   * sărită). La finalizarea unui task, interfața întreabă dacă trebuie marcate și ele ca făcute –
   * de regulă clientul sărit este vizitat luna următoare, pentru ambele perioade.
   */
  async skipped(id: string, auth: AuthContext): Promise<TaskDto[]> {
    const task = await this.find(id, auth);
    if (!task.obligationId) return [];
    const rows = await this.prisma.db.task.findMany({
      where: {
        AND: [
          this.access.taskScope(auth.user),
          {
            obligationId: task.obligationId,
            id: { not: task.id },
            status: { in: OPEN },
            dueDate: { lt: task.dueDate },
          },
        ],
      },
      include: taskInclude,
      orderBy: { dueDate: 'asc' },
      take: 24,
    });
    return rows.map(toTaskDto);
  }

  /** Istoricul unui task, reconstituit din jurnalul de activitate. */
  async history(id: string, auth: AuthContext): Promise<TaskHistoryEntryDto[]> {
    await this.find(id, auth);
    const rows = await this.prisma.db.activityLog.findMany({
      where: { entityType: 'task', entityId: id },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { user: { select: { id: true, firstName: true, lastName: true } } },
    });
    return rows.map((row) => {
      const metadata = row.metadata as { changes?: FieldChange[] } | null;
      return {
        id: row.id,
        action: row.action,
        createdAt: row.createdAt.toISOString(),
        user: row.user,
        changes: Array.isArray(metadata?.changes) ? metadata.changes : [],
      };
    });
  }

  /** Datele pentru pagina principală: restanțe, termene de azi și din următoarele 7 zile. */
  async overview(scope: 'mine' | 'all', auth: AuthContext): Promise<TasksOverviewDto> {
    const today = this.config.today();
    const todayDate = parseDateOnly(today);
    const weekAhead = parseDateOnly(addDays(today, 7));
    const base: Prisma.TaskWhereInput = {
      AND: [
        this.access.taskScope(auth.user),
        { status: { in: OPEN } },
        scope === 'mine' ? { assigneeId: auth.user.id } : {},
      ],
    };
    // Un task este restant abia după ce au trecut atât data planificată, cât și perioada lui
    // (luna sau săptămâna în care poate fi făcut); până atunci este „încă în termen”.
    const periodOver: Prisma.TaskWhereInput = {
      OR: [{ periodEnd: null }, { periodEnd: { lt: todayDate } }],
    };
    const buckets = {
      overdue: { AND: [base, { dueDate: { lt: todayDate } }, periodOver] },
      inPeriod: { AND: [base, { dueDate: { lt: todayDate }, periodEnd: { gte: todayDate } }] },
      dueToday: { ...base, dueDate: todayDate },
      upcoming: { ...base, dueDate: { gt: todayDate, lte: weekAhead } },
    } satisfies Record<string, Prisma.TaskWhereInput>;

    const fetch = (where: Prisma.TaskWhereInput) =>
      this.prisma.db.task.findMany({
        where,
        include: taskInclude,
        orderBy: [{ dueDate: 'asc' }, BY_TIME, { priority: 'desc' }],
        take: OVERVIEW_LIMIT,
      });
    const missingSheets: Prisma.TaskWhereInput = {
      AND: [
        this.access.taskScope(auth.user),
        MISSING_SHEETS,
        scope === 'mine' ? { assigneeId: auth.user.id } : {},
      ],
    };
    const [
      overdue,
      inPeriod,
      dueToday,
      upcoming,
      overdueCount,
      inPeriodCount,
      dueTodayCount,
      upcomingCount,
      visitsMissingSheets,
    ] = await Promise.all([
      fetch(buckets.overdue),
      fetch(buckets.inPeriod),
      fetch(buckets.dueToday),
      fetch(buckets.upcoming),
      this.prisma.db.task.count({ where: buckets.overdue }),
      this.prisma.db.task.count({ where: buckets.inPeriod }),
      this.prisma.db.task.count({ where: buckets.dueToday }),
      this.prisma.db.task.count({ where: buckets.upcoming }),
      this.prisma.db.task.count({ where: missingSheets }),
    ]);

    return {
      today,
      overdue: overdue.map(toTaskDto),
      inPeriod: inPeriod.map(toTaskDto),
      dueToday: dueToday.map(toTaskDto),
      upcoming: upcoming.map(toTaskDto),
      counts: {
        overdue: overdueCount,
        inPeriod: inPeriodCount,
        dueToday: dueTodayCount,
        upcoming: upcomingCount,
      },
      visitsMissingSheets,
    };
  }

  private async find(id: string, auth: AuthContext): Promise<TaskRow> {
    const row = await this.prisma.db.task.findFirst({
      where: { id, ...this.access.taskScope(auth.user) },
      include: taskInclude,
    });
    if (!row) throw AppException.notFound('Activitatea nu există.');
    return row;
  }

  /** Momentul și autorul finalizării se rețin doar cât timp task-ul este „Finalizat”. */
  private completionFields(
    status: TaskStatus,
    userId: string,
  ): { completedAt: Date | null; completedById: string | null } {
    return status === 'DONE'
      ? { completedAt: new Date(), completedById: userId }
      : { completedAt: null, completedById: null };
  }
}
