/**
 * THE RE-SKIN SURFACE.
 *
 * Edit this file, restart, and the ordering site AND both printed slips carry the new
 * restaurant's identity. Nothing else needs to change to demo for a different prospect.
 *
 * Canterro is fictional. Replace it with the prospect's real details before a meeting.
 */

/** A paid extra, or one component of a combo. */
export interface ConfigOption {
  name: string;
  /** Omit or 0 for no upcharge. */
  priceCents?: number;
}

/**
 * One required pick on a combo — "Choose your pasta", "Choose your side". Rendered as a
 * dropdown; the customer must land on one of `options` (the first is preselected).
 */
export interface ConfigChoiceGroup {
  group: string;
  options: ConfigOption[];
}

export interface ConfigMenuItem {
  id: string;
  name: string;
  /**
   * Optional Chinese name for bilingual restaurants. When present it is shown on the
   * site and printed on both slips (the ticket renderer bundles Noto Sans SC, so CJK
   * survives the 1-bit raster pass).
   */
  nameZh?: string;
  /** One line in the restaurant's own voice. Prints under the name on both slips. */
  description: string;
  priceCents: number;

  /**
   * Ingredients a customer may leave out. Always free. These print as LOUD inverted
   * bars on the kitchen chit — a missed "no peanuts" is the failure that matters most.
   */
  removable?: string[];

  /** Paid extras. Each selected add-on is added to the line price. */
  addOns?: ConfigOption[];

  /**
   * Present = this item is a combo, and every group must be resolved before it can be
   * added to the cart.
   */
  choices?: ConfigChoiceGroup[];
}

export interface ConfigMenuCategory {
  category: string;
  items: ConfigMenuItem[];
  /**
   * Optional service window for the whole category — lunch specials at lunch, combos
   * until close. Outside it the section stays visible (a prospect should see the whole
   * menu) but is greyed and cannot be ordered, and the server rejects it too.
   *
   * `days` is a list of JS weekdays (0 = Sunday); omit for every day.
   */
  availableDuring?: { open: string; close: string; days?: number[] };
}

/** 24-hour "HH:MM". `close` must be later than `open` on the same day. */
export interface ServiceWindow {
  open: string;
  close: string;
}

export const RESTAURANT = {
  name: 'Canterro',
  tagline: 'Trattoria · Pasta made daily',
  phone: '(704) 555-0100',
  address: { line1: '1200 Central Ave', city: 'Charlotte, NC 28204' },

  /** Drives the site's entire color system via a CSS custom property. */
  accent: '#7A1F2B',

  /**
   * Keyed by JS weekday: 0 = Sunday. A missing day is closed.
   *
   * DEMO SETTING: open 24/7, so the demo places a real order whenever it's shown —
   * a 9am pitch and an 11pm one both need to work. `24:00` is the explicit end-of-day
   * marker (not `23:59`, which leaves a one-minute dead zone), and a full-day window
   * makes pickup slots roll past midnight instead of running out late at night.
   *
   * For a real prospect, replace with their actual service windows, e.g.:
   *   0: [{ open: '16:00', close: '21:00' }],   // Sunday 4–9pm
   *   // omit Monday entirely — closed
   *   2: [{ open: '11:00', close: '14:30' },    // Tuesday lunch
   *       { open: '17:00', close: '22:00' }],   //   ...and dinner
   */
  hours: {
    0: [{ open: '00:00', close: '24:00' }],
    1: [{ open: '00:00', close: '24:00' }],
    2: [{ open: '00:00', close: '24:00' }],
    3: [{ open: '00:00', close: '24:00' }],
    4: [{ open: '00:00', close: '24:00' }],
    5: [{ open: '00:00', close: '24:00' }],
    6: [{ open: '00:00', close: '24:00' }],
  } as Record<number, ServiceWindow[]>,

  /** Mecklenburg County, NC prepared-food rate. */
  taxRate: 0.0725,

  /** Earliest pickup is this many minutes from now, rounded up to a quarter hour. */
  pickupLeadMinutes: 25,

  /**
   * Which slips to print per order, in order.
   *
   * The two slips print SEQUENTIALLY — the printer holds one job at a time, so the
   * receipt can't start until the kitchen chit has confirmed. Dropping to
   * `['kitchen']` roughly halves the time from "Place order" to "confirmed", which is
   * worth considering if the demo feels slow: the kitchen chit is the one that makes
   * the point, and the receipt is the one nobody watches print.
   */
  slips: ['kitchen', 'receipt'] as ('kitchen' | 'receipt')[],

  modifiers: ['gluten-free pasta', 'no cheese', 'nut allergy', 'sauce on the side'],

  menu: [
    {
      category: 'Pranzo · Lunch Specials',
      /**
       * The classic lunch-menu rule: cheaper plates, only between these hours. Outside
       * the window the section greys out and the server refuses the order, so a demo at
       * 9pm can't slip a lunch price past the kitchen.
       */
      availableDuring: { open: '11:00', close: '15:00' },
      items: [
        {
          id: 'lun-past',
          name: 'Pasta del Giorno',
          description: "the kitchen's pasta of the day, half portion, with focaccia",
          priceCents: 1400,
          removable: ['focaccia', 'parmigiano', 'chili flakes'],
          addOns: [
            { name: 'side insalata', priceCents: 400 },
            { name: 'grilled chicken', priceCents: 600 },
          ],
        },
        {
          id: 'lun-panin',
          name: 'Panino Caprese',
          description: 'mozzarella di bufala, tomato, basil, aged balsamic',
          priceCents: 1300,
          removable: ['tomato', 'basil', 'balsamic', 'mozzarella'],
          addOns: [
            { name: 'prosciutto', priceCents: 500 },
            { name: 'side insalata', priceCents: 400 },
          ],
        },
      ],
    },
    {
      category: 'Combinazioni',
      /** Combo platters run from lunch through close. */
      availableDuring: { open: '11:00', close: '23:00' },
      items: [
        {
          id: 'combo-primo',
          name: 'Combinazione Primo',
          description: 'one pasta, one side, one dolce — a full plate at one price',
          priceCents: 3200,
          choices: [
            {
              group: 'Choose your pasta',
              options: [
                { name: 'Cacio e Pepe' },
                { name: 'Rigatoni alla Carbonara', priceCents: 200 },
                { name: 'Pappardelle al Cinghiale', priceCents: 500 },
              ],
            },
            {
              group: 'Choose your side',
              options: [
                { name: 'Insalata Mista' },
                { name: 'Focaccia al Rosmarino' },
                { name: 'Patate Arrosto', priceCents: 150 },
              ],
            },
            {
              group: 'Choose your dolce',
              options: [
                { name: 'Tiramisù' },
                { name: 'Gelato al Pistacchio' },
              ],
            },
          ],
          removable: ['parmigiano', 'chili flakes'],
          addOns: [{ name: 'glass of chianti', priceCents: 900 }],
        },
        {
          id: 'combo-due',
          name: 'Combinazione per Due',
          description: 'two antipasti, two pastas, one dolce to share',
          priceCents: 5800,
          choices: [
            {
              group: 'Choose your antipasto',
              options: [
                { name: 'Bruschetta al Pomodoro' },
                { name: 'Arancini di Riso', priceCents: 200 },
              ],
            },
            {
              group: 'Choose your first pasta',
              options: [
                { name: 'Cacio e Pepe' },
                { name: 'Rigatoni alla Carbonara', priceCents: 200 },
              ],
            },
            {
              group: 'Choose your second pasta',
              options: [
                { name: 'Cacio e Pepe' },
                { name: 'Pappardelle al Cinghiale', priceCents: 500 },
              ],
            },
          ],
          addOns: [{ name: 'bottle of chianti', priceCents: 3400 }],
        },
      ],
    },
    {
      category: 'Antipasti',
      items: [
        {
          id: 'brs',
          name: 'Bruschetta al Pomodoro',
          description: 'grilled country bread, marinated tomato, basil',
          priceCents: 1000,
          removable: ['garlic', 'basil', 'red onion'],
          addOns: [
            { name: 'burrata', priceCents: 600 },
            { name: 'prosciutto', priceCents: 500 },
          ],
        },
        {
          id: 'arn',
          name: 'Arancini di Riso',
          description: 'saffron risotto, mozzarella, spicy tomato',
          priceCents: 1200,
          removable: ['spicy tomato', 'parmigiano'],
          addOns: [{ name: 'extra arancino', priceCents: 400 }],
        },
      ],
    },
    {
      category: 'Paste',
      items: [
        {
          id: 'cgh',
          name: 'Pappardelle al Cinghiale',
          description: 'hand-cut pasta, slow-braised wild boar, pecorino',
          priceCents: 2600,
          removable: ['pecorino', 'chili flakes', 'rosemary'],
          addOns: [
            { name: 'extra pecorino', priceCents: 300 },
            { name: 'side focaccia', priceCents: 400 },
          ],
        },
        {
          id: 'cbn',
          name: 'Rigatoni alla Carbonara',
          description: 'guanciale, egg yolk, black pepper, pecorino romano',
          priceCents: 2200,
          removable: ['guanciale', 'black pepper', 'pecorino romano'],
          addOns: [
            { name: 'extra guanciale', priceCents: 500 },
            { name: 'side insalata', priceCents: 400 },
          ],
        },
        {
          id: 'cci',
          name: 'Cacio e Pepe',
          description: 'tonnarelli, pecorino romano, cracked pepper',
          priceCents: 1900,
          removable: ['cracked pepper'],
          addOns: [
            { name: 'extra pecorino', priceCents: 300 },
            { name: 'grilled chicken', priceCents: 600 },
          ],
        },
      ],
    },
    {
      category: 'Secondi',
      items: [
        {
          id: 'plo',
          name: 'Pollo al Mattone',
          description: 'brick-pressed half chicken, rosemary, lemon',
          priceCents: 2800,
          removable: ['rosemary', 'lemon', 'garlic'],
          addOns: [
            { name: 'patate arrosto', priceCents: 500 },
            { name: 'side insalata', priceCents: 400 },
          ],
        },
        {
          id: 'brz',
          name: 'Branzino al Forno',
          description: 'whole roasted sea bass, fennel, castelvetrano olives',
          priceCents: 3200,
          removable: ['fennel', 'olives', 'capers'],
          addOns: [{ name: 'patate arrosto', priceCents: 500 }],
        },
      ],
    },
    {
      category: 'Dolci',
      items: [
        {
          id: 'tir',
          name: 'Tiramisù',
          description: 'espresso-soaked savoiardi, mascarpone, cocoa',
          priceCents: 1100,
          removable: ['cocoa'],
        },
        {
          id: 'gel',
          name: 'Gelato al Pistacchio',
          description: 'Bronte pistachio, made in house daily',
          priceCents: 900,
          addOns: [{ name: 'affogato shot', priceCents: 250 }],
        },
      ],
    },
  ] as ConfigMenuCategory[],
};
