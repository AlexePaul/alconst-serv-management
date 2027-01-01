// Identitatea vizuală a aplicației: bleumarinul din logo-ul Alconst Serv și culorile semnalizării de
// securitate (definite în main.css).
export default defineAppConfig({
  ui: {
    colors: {
      primary: 'brand',
      info: 'brand',
      error: 'sign-red',
      warning: 'sign-yellow',
      success: 'sign-green',
      neutral: 'slate'
    },
    button: {
      slots: { base: 'font-semibold active:scale-[0.98] transition-[color,background-color,transform]' }
    },
    card: {
      slots: { root: 'rounded-xl ring-0 shadow-none' }
    },
    modal: {
      slots: {
        content: 'app-modal',
        // Un titlu cu descriere lungă nu se mai suprapune cu primul câmp pe telefon.
        header: 'shrink-0',
        title: 'font-display text-xl font-bold pr-8'
      },
      variants: { overlay: { true: { overlay: 'bg-brand-950/50' } } }
    },
    drawer: {
      slots: {
        overlay: 'bg-brand-950/50',
        content: 'ring-0',
        container: 'px-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]'
      },
      compoundVariants: [{ direction: 'bottom' as const, inset: false, class: { content: 'rounded-t-[1.25rem]' } }]
    },
    dashboardNavbar: {
      slots: {
        // Sub bara de stare a telefonului, când aplicația rulează pe tot ecranul.
        root: 'box-content pt-[env(safe-area-inset-top)] max-lg:border-b-0',
        title: 'font-display text-xl font-bold'
      }
    },
    dashboardToolbar: {
      slots: { root: 'max-lg:border-b-0' }
    },
    dashboardPanel: {
      slots: { body: 'max-lg:pt-1 overscroll-contain' }
    },
    navigationMenu: {
      slots: { link: 'max-lg:py-2.5 max-lg:text-base' }
    }
  }
})
