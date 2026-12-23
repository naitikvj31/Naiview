/**
 * Sample data for development and tests. Every company, person and domain here is made up;
 * domains use the reserved .example ending so no link can ever reach a real business.
 */
import { eq } from 'drizzle-orm';
import { randomId, uuidv7 } from '../src/platform/crypto';
import type { Deps } from '../src/platform/deps';
import { categories, listings, type ListingAttributes, needs, type PricingPlan } from '../src/modules/catalog/tables';
import { outboundLinks } from '../src/modules/commerce/tables';
import { users } from '../src/modules/identity/tables';
import { reviews, reviewStatusHistory, type PartRatings } from '../src/modules/reviews/tables';
import { vendorMembers, vendors } from '../src/modules/vendors/tables';
import { buildTrustMap, refreshListingStats } from '../src/modules/discovery';

export interface SampleSummary {
  categories: number;
  listings: number;
  reviews: number;
  /** Emails of the seeded business owners (first-name@domain). */
  ownerEmails: string[];
  /** Emails of seeded reviewers. */
  reviewerEmails: string[];
}

export async function seedSampleData(deps: Deps): Promise<SampleSummary> {
  /** Small seeded random generator, so every run makes the same data. */
  let state = 20261221;
  function rnd(): number {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  }
  const pickOne = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const DAY = 86_400_000;

  const db = deps.db;
  const now = deps.now().getTime();

  // ---- Categories -----------------------------------------------------------------------------
  const CATS = [
    { slug: 'crm', name: 'CRM software', listName: 'CRM software', icon: 'users', description: 'Tools to track leads, customers and deals, from WhatsApp follow-ups to GST-ready quotes.' },
    { slug: 'accounting', name: 'Accounting software', listName: 'accounting software', icon: 'chart', description: 'Bookkeeping, invoicing and GST returns for Indian businesses.' },
    { slug: 'hr-payroll', name: 'HR and payroll software', listName: 'HR and payroll software', icon: 'user', description: 'Attendance, leave, payroll, PF and ESI for growing teams.' },
    { slug: 'helpdesk', name: 'Helpdesk software', listName: 'helpdesk software', icon: 'chat', description: 'Shared inboxes and ticketing for customer support teams.' },
    { slug: 'marketing-agencies', name: 'Marketing agencies', listName: 'marketing agencies', icon: 'sparkle', description: 'Agencies for SEO, ads, social media and content.' },
    { slug: 'logistics', name: 'Logistics and shipping', listName: 'logistics companies', icon: 'box', description: 'Courier, freight and warehousing partners across India.' },
  ];
  const catId = new Map<string, string>();
  for (const [i, c] of CATS.entries()) {
    const id = uuidv7(now - 900 * DAY);
    catId.set(c.slug, id);
    await db.insert(categories).values({ id, ...c, sort: i * 10, createdAt: new Date(now - 900 * DAY) });
  }

  // ---- Needs: what buyers of each category ask for. [label, how it reads after "software for", odds that it works] ------
  // Odds are per product, in the order the products are listed below.
  const NEEDS: Record<string, [slug: string, name: string, phrase: string, odds: number[]][]> = {
    crm: [
      ['whatsapp-follow-ups', 'WhatsApp follow-ups', 'WhatsApp follow-ups', [0.95, 0.8, 0.65, 0.85, 0.3, 0.7]],
      ['gst-quotes', 'GST-ready quotes', 'GST-ready quotes', [0.75, 0.95, 0.75, 0.5, 0.85, 0.5]],
      ['field-team', 'Field team on mobile', 'field teams on mobile', [0.85, 0.65, 0.95, 0.65, 0.55, 0.6]],
      ['quick-start', 'Running within a day', 'getting started within a day', [0.7, 0.92, 0.4, 0.7, 0.3, 0.9]],
      ['tally', 'Works with Tally', 'teams that use Tally', [0.45, 0.9, 0.7, 0.25, 0.92, 0.2]],
      ['hindi', 'Usable in Hindi', 'teams that work in Hindi', [0.6, 0.8, 0.65, 0.6, 0.5, 0.6]],
    ],
    accounting: [
      ['gst-returns', 'GST returns', 'GST returns', [0.95, 0.7, 0.9, 0.7, 0.3]],
      ['e-invoices', 'E-invoices', 'e-invoices', [0.9, 0.6, 0.8, 0.75, 0.2]],
      ['ca-access', 'Sharing books with a CA', 'sharing books with a CA', [0.85, 0.45, 0.95, 0.6, 0.35]],
      ['bank-matching', 'Matching bank entries', 'matching bank entries', [0.6, 0.35, 0.7, 0.95, 0.2]],
      ['shop-billing', 'Quick billing at the counter', 'quick billing at the counter', [0.65, 0.95, 0.4, 0.4, 0.75]],
      ['phone', 'Running it from a phone', 'running it from a phone', [0.55, 0.9, 0.5, 0.6, 0.9]],
    ],
    'hr-payroll': [
      ['pf-esi', 'PF and ESI filing', 'PF and ESI filing', [0.92, 0.8]],
      ['shifts', 'Shift attendance', 'shift attendance', [0.6, 0.95]],
      ['payslips', 'Payslips on WhatsApp', 'payslips on WhatsApp', [0.8, 0.5]],
      ['leave', 'Leave requests on a phone', 'leave requests on a phone', [0.85, 0.55]],
      ['contract-staff', 'Contract workers', 'contract workers', [0.5, 0.9]],
    ],
    helpdesk: [
      ['whatsapp-inbox', 'WhatsApp and email together', 'WhatsApp and email together', [0.92]],
      ['ownership', 'Every ticket has an owner', 'clear ownership of tickets', [0.85]],
      ['languages', 'Replies in Hindi', 'replies in Hindi', [0.55]],
    ],
    'marketing-agencies': [
      ['leads', 'More leads from ads', 'leads from ads', [0.85, 0.3]],
      ['google', 'Ranking on Google', 'ranking on Google', [0.7, 0.35]],
      ['brand', 'Brand and packaging', 'brand and packaging', [0.4, 0.95]],
      ['clear-reports', 'Reports you can follow', 'reports you can follow', [0.75, 0.6]],
    ],
    logistics: [
      ['on-time', 'On-time delivery', 'on-time delivery', [0.8]],
      ['small-towns', 'Delivery to small towns', 'delivery to small towns', [0.85]],
      ['tracking', 'Live tracking', 'live tracking', [0.6]],
    ],
  };
  const needIds = new Map<string, string>();
  for (const [cat, list] of Object.entries(NEEDS)) {
    for (const [i, [slug, name, phrase]] of list.entries()) {
      const id = uuidv7(now - 900 * DAY);
      needIds.set(`${cat}/${slug}`, id);
      await db.insert(needs).values({ id, categoryId: catId.get(cat)!, slug, name, phrase, sort: i * 10, createdAt: new Date(now - 900 * DAY) });
    }
  }
  /** Answers have their own generator, so adding needs never changes the sample ratings and texts. */
  let needState = 7;
  const needRnd = (): number => (needState = (needState * 48271) % 0x7fffffff) / 0x7fffffff;
  const answersFor = (cat: string, place: number): Record<string, boolean> =>
    Object.fromEntries(
      (NEEDS[cat] ?? []).flatMap(([slug, , , odds]) => {
        const [skips, works] = [needRnd() < 0.12, needRnd() < (odds[place] ?? 0.5)];
        return skips ? [] : [[needIds.get(`${cat}/${slug}`)!, works]];
      }),
    );
  const PROMISES: Record<string, string[]> = {
    'patang-crm': ['crm/whatsapp-follow-ups', 'crm/field-team', 'crm/quick-start'],
    'meghdoot-crm': ['crm/field-team', 'crm/whatsapp-follow-ups'],
    'saral-books': ['accounting/gst-returns', 'accounting/ca-access'],
  };

  // ---- Listings -------------------------------------------------------------------------------
  interface L {
    slug: string; name: string; company: string; domain: string; cat: string; color: string; type?: 'software' | 'service';
    tagline: string; city: string; founded: number; team: string; reviews: number; bias: number;
    features: string[]; integrations: string[]; plans: PricingPlan[];
  }
  const plan = (name: string, usd: number | null, bestFor: string, unit = 'per user / month', trialDays: number | null = 14): PricingPlan => ({
    name, priceCents: usd === null ? null : Math.round(usd * 100), unit, bestFor, trialDays,
  });
  const CRM_FEATURES = ['Lead tracking', 'WhatsApp follow-ups', 'Sales pipeline', 'GST-ready quotes', 'Mobile app', 'Reports and dashboards', 'Email templates', 'Team targets'];
  const LIST: L[] = [
    { slug: 'patang-crm', name: 'Patang CRM', company: 'Patang Labs', domain: 'patangcrm.example', cat: 'crm', color: 'indigo', tagline: 'Simple CRM for Indian sales teams, with WhatsApp built in.', city: 'Pune', founded: 2018, team: '51-200', reviews: 14, bias: 4.4, features: CRM_FEATURES, integrations: ['WhatsApp', 'Gmail', 'Tally', 'Razorpay'], plans: [plan('Free', 0, 'Up to 2 users', 'per user / month', null), plan('Growth', 12, 'Small sales teams'), plan('Pro', 24, 'Growing teams with targets')] },
    { slug: 'saral-sales', name: 'Saral Sales', company: 'Saral Software', domain: 'saralsales.example', cat: 'crm', color: 'orange', tagline: 'Pipeline and follow-ups for small businesses.', city: 'Ahmedabad', founded: 2016, team: '11-50', reviews: 11, bias: 4.1, features: CRM_FEATURES.slice(0, 6), integrations: ['WhatsApp', 'Tally', 'IndiaMART'], plans: [plan('Starter', 8, 'Shops and traders'), plan('Business', 15, 'Teams of 5 to 50')] },
    { slug: 'meghdoot-crm', name: 'Meghdoot CRM', company: 'Meghdoot Cloud', domain: 'meghdoot.example', cat: 'crm', color: 'blue', tagline: 'CRM and field sales in one app.', city: 'Bengaluru', founded: 2015, team: '201-1000', reviews: 9, bias: 3.9, features: CRM_FEATURES, integrations: ['Gmail', 'Outlook', 'Zapier'], plans: [plan('Standard', 18, 'Field sales teams'), plan('Enterprise', null, 'Large teams', 'custom quote', null)] },
    { slug: 'taara-crm', name: 'Taara CRM', company: 'Taara Technologies', domain: 'taaracrm.example', cat: 'crm', color: 'pink', tagline: 'Lead management for real estate and education.', city: 'Jaipur', founded: 2019, team: '11-50', reviews: 7, bias: 4.0, features: CRM_FEATURES.slice(0, 5), integrations: ['WhatsApp', '99acres', 'Facebook Lead Ads'], plans: [plan('Free', 0, '1 user', 'per user / month', null), plan('Team', 10, 'Small teams')] },
    { slug: 'chakra-crm', name: 'Chakra CRM', company: 'Chakra Systems', domain: 'chakracrm.example', cat: 'crm', color: 'green', tagline: 'Distributor and dealer CRM for manufacturers.', city: 'Coimbatore', founded: 2014, team: '51-200', reviews: 6, bias: 3.7, features: ['Dealer portal', 'Order booking', 'Sales pipeline', 'Mobile app', 'Reports and dashboards'], integrations: ['Tally', 'SAP Business One'], plans: [plan('Dealer', 20, 'Manufacturers'), plan('Enterprise', null, 'Large networks', 'custom quote', null)] },
    { slug: 'neev-crm', name: 'Neev CRM', company: 'Neev Apps', domain: 'neevcrm.example', cat: 'crm', color: 'violet', tagline: 'A first CRM for one-person businesses.', city: 'Indore', founded: 2023, team: '1-10', reviews: 2, bias: 4.5, features: ['Lead tracking', 'Mobile app'], integrations: ['WhatsApp'], plans: [plan('Solo', 4, 'Freelancers')] },
    { slug: 'saral-books', name: 'Saral Books', company: 'Saral Software', domain: 'saralbooks.example', cat: 'accounting', color: 'teal', tagline: 'GST billing and bookkeeping that your CA will like.', city: 'Ahmedabad', founded: 2012, team: '201-1000', reviews: 10, bias: 4.3, features: ['GST invoices', 'E-way bills', 'Bank reconciliation', 'Inventory', 'GSTR filing'], integrations: ['Tally', 'Razorpay', 'ICICI Bank'], plans: [plan('Basic', 6, 'Single business', 'per business / month'), plan('Pro', 14, 'Multiple branches', 'per business / month')] },
    { slug: 'hisaab-pro', name: 'Hisaab Pro', company: 'Hisaab Fintech', domain: 'hisaabpro.example', cat: 'accounting', color: 'green', tagline: 'Billing app for shops and traders.', city: 'Surat', founded: 2017, team: '51-200', reviews: 8, bias: 4.0, features: ['GST invoices', 'Inventory', 'Payment reminders'], integrations: ['WhatsApp', 'UPI'], plans: [plan('Free', 0, 'Billing only', 'per business / month', null), plan('Gold', 5, 'Shops', 'per business / month')] },
    { slug: 'bahi-ledger', name: 'Bahi Ledger', company: 'Bahi Digital', domain: 'bahiledger.example', cat: 'accounting', color: 'orange', tagline: 'Online accounting for CA firms and their clients.', city: 'Kolkata', founded: 2016, team: '11-50', reviews: 6, bias: 3.8, features: ['Client workspace', 'GSTR filing', 'TDS'], integrations: ['Tally'], plans: [plan('Firm', 30, 'CA firms', 'per firm / month')] },
    { slug: 'ganit-books', name: 'Ganit Books', company: 'Ganit Labs', domain: 'ganitbooks.example', cat: 'accounting', color: 'blue', tagline: 'Accounting with automatic bank feeds.', city: 'Hyderabad', founded: 2020, team: '11-50', reviews: 5, bias: 4.2, features: ['Bank reconciliation', 'GST invoices', 'Expense tracking'], integrations: ['HDFC Bank', 'Razorpay'], plans: [plan('Standard', 9, 'Startups', 'per business / month')] },
    { slug: 'khata-cloud', name: 'Khata Cloud', company: 'Khata Cloud', domain: 'khatacloud.example', cat: 'accounting', color: 'pink', tagline: 'Simple khata and udhaar tracking.', city: 'Lucknow', founded: 2021, team: '1-10', reviews: 4, bias: 3.6, features: ['Udhaar tracking', 'Payment reminders'], integrations: ['WhatsApp', 'UPI'], plans: [plan('Free', 0, 'Everyone', 'per business / month', null)] },
    { slug: 'meghdoot-hr', name: 'Meghdoot HR', company: 'Meghdoot Cloud', domain: 'meghdoothr.example', cat: 'hr-payroll', color: 'blue', tagline: 'Payroll with PF, ESI and PT handled for you.', city: 'Bengaluru', founded: 2017, team: '201-1000', reviews: 7, bias: 4.1, features: ['Payroll', 'Attendance', 'Leave', 'PF and ESI', 'Employee app'], integrations: ['Saral Books', 'Biometric devices'], plans: [plan('Core', 3, 'Up to 50 employees', 'per employee / month')] },
    { slug: 'vetan-payroll', name: 'Vetan Payroll', company: 'Vetan Software', domain: 'vetan.example', cat: 'hr-payroll', color: 'green', tagline: 'Payroll for factories and shift workers.', city: 'Ludhiana', founded: 2013, team: '51-200', reviews: 4, bias: 3.8, features: ['Payroll', 'Shift rosters', 'Attendance'], integrations: ['Biometric devices'], plans: [plan('Plant', 2, 'Factories', 'per employee / month')] },
    { slug: 'sahayak-desk', name: 'Sahayak Desk', company: 'Sahayak Tech', domain: 'sahayakdesk.example', cat: 'helpdesk', color: 'violet', tagline: 'Helpdesk with WhatsApp, email and phone in one inbox.', city: 'Chennai', founded: 2018, team: '51-200', reviews: 5, bias: 4.2, features: ['Shared inbox', 'WhatsApp', 'SLAs', 'Knowledge base'], integrations: ['WhatsApp', 'Gmail', 'Exotel'], plans: [plan('Free', 0, 'Up to 3 agents', 'per agent / month', null), plan('Growth', 15, 'Support teams', 'per agent / month')] },
    { slug: 'growthwala-digital', name: 'Growthwala Digital', company: 'Growthwala Digital', domain: 'growthwala.example', cat: 'marketing-agencies', color: 'orange', type: 'service', tagline: 'Performance marketing agency for D2C brands.', city: 'Mumbai', founded: 2017, team: '51-200', reviews: 6, bias: 4.0, features: ['Google Ads', 'Meta Ads', 'SEO', 'Content'], integrations: [], plans: [plan('Retainer', 1500, 'D2C brands', 'per month', null)] },
    { slug: 'dhaaga-studio', name: 'Dhaaga Studio', company: 'Dhaaga Studio', domain: 'dhaagastudio.example', cat: 'marketing-agencies', color: 'pink', type: 'service', tagline: 'Brand and packaging design studio.', city: 'Delhi', founded: 2019, team: '11-50', reviews: 3, bias: 4.6, features: ['Branding', 'Packaging', 'Social media'], integrations: [], plans: [plan('Project', null, 'New brands', 'custom quote', null)] },
    { slug: 'bharat-logistics', name: 'Bharat Logistics', company: 'Bharat Logistics', domain: 'bharatlogistics.example', cat: 'logistics', color: 'teal', type: 'service', tagline: 'Part-truck and full-truck freight across 600 cities.', city: 'Nagpur', founded: 2009, team: '1000+', reviews: 5, bias: 3.7, features: ['Part-truck loads', 'Full-truck loads', 'Tracking', 'Warehousing'], integrations: [], plans: [] },
  ];

  const reviewerNames = [
    'Ananya Sharma', 'Rohit Verma', 'Priya Nair', 'Arjun Mehta', 'Kavya Iyer', 'Vikram Singh', 'Neha Gupta', 'Rahul Joshi', 'Sneha Reddy', 'Aditya Kulkarni',
    'Pooja Desai', 'Karan Malhotra', 'Divya Menon', 'Siddharth Rao', 'Meera Pillai', 'Amit Patel', 'Ritu Agarwal', 'Nikhil Bansal', 'Shreya Das', 'Manish Yadav',
    'Isha Kapoor', 'Varun Chawla', 'Tanvi Shah', 'Harsh Vardhan', 'Swati Mishra', 'Gaurav Saxena', 'Nisha Thakur', 'Abhishek Jain', 'Lakshmi Rao', 'Farhan Qureshi',
    'Deepa Krishnan', 'Yash Goel', 'Aarti Bhatt', 'Sameer Khan', 'Rekha Pandey', 'Manoj Tiwari', 'Kriti Arora', 'Sanjay Dubey', 'Payal Sethi', 'Imran Shaikh',
  ];
  const companies: [string, string, string, string][] = [
    ['Kiran Traders', 'kirantraders.example', 'retail', '11_50'],
    ['Leafy Foods', 'leafyfoods.example', 'retail', '51_200'],
    ['Bharat Steel Works', 'bharatsteel.example', 'manufacturing', '201_1000'],
    ['Sunrise Realty', 'sunriserealty.example', 'real_estate', '11_50'],
    ['Vidya Coaching', 'vidyacoaching.example', 'education', '11_50'],
    ['Arogya Clinics', 'arogyaclinics.example', 'healthcare', '51_200'],
    ['Pixel Mantra', 'pixelmantra.example', 'it', '1_10'],
    ['Sagar Hotels', 'sagarhotels.example', 'hospitality', '51_200'],
  ];

  const userIds: string[] = [];
  for (const [i, full] of reviewerNames.entries()) {
    const [co, dom] = companies[i % companies.length]!;
    const email = `${full.split(' ')[0]!.toLowerCase()}@${dom}`;
    const id = uuidv7(now - (700 - i) * DAY);
    userIds.push(id);
    await db.insert(users).values({
      id, emailHash: await deps.keys.hash('email', email), emailEnc: await deps.keys.encrypt(email), emailDomain: dom,
      displayName: full, displayStyle: 'first_initial', companyName: co, state: 'active', verificationLevel: [1, 2, 2, 3][i % 4]!,
      termsAcceptedAt: new Date(now - (700 - i) * DAY), createdAt: new Date(now - (700 - i) * DAY), updatedAt: new Date(now - (700 - i) * DAY),
    });
  }

  // ---- Review text, written for each category so a review reads like the product it is about ---------
  // Keep every list's length (5 likes, dislikes and problems; 5 good, 3 middling and 3 low titles): the seeded random
  // picks depend on it, so changing a length changes every sample rating.
  /** Lower-cases a feature name unless it is a proper name like "WhatsApp" or "Google Ads". */
  const lower = (f: string) => (/[A-Z]/.test(f.slice(1)) ? f : f.toLowerCase());
  type Like = (n: string, f: string) => string;
  type Dislike = (n: string) => string;
  const TEXT: Record<string, { likes: Like[]; dislikes: Dislike[]; problems: string[] }> = {
    crm: {
      likes: [
        (n, f) => `Setting up the ${lower(f)} feature took one afternoon, and it fits the way our team actually sells. The ${n} support team answered on WhatsApp within the hour.`,
        (n, f) => `We moved from spreadsheets to ${n} and finally know which leads are going cold. The ${lower(f)} feature alone saves my team about an hour a day.`,
        (_, f) => `Clean screens, a fast mobile app, and our field staff learned the ${lower(f)} feature without training. Pricing in dollars was clear up front.`,
        (_, f) => `The reports show me where each deal is stuck. I use the ${lower(f)} feature every morning, and it rarely breaks.`,
        (_, f) => `Onboarding call was useful and they imported our old data for free. The ${lower(f)} feature fits how Indian customers like to be followed up.`,
      ],
      dislikes: [
        (n) => `Custom reports need a higher plan, and the export to Excel loses some formatting. ${n} could also explain its dollar pricing for GST invoices better.`,
        () => 'The desktop screens feel slow when we have more than a few thousand records. Some settings are hidden three menus deep.',
        () => 'Support is quick on weekdays but slow on Saturdays, which is our busiest day. A Hindi interface would help our older staff.',
        () => 'Integrations with our accounting tool needed a paid add-on. The mobile app logs out too often.',
        () => 'Price went up after the first year. Bulk editing is clumsy, so we still fix some data by hand.',
      ],
      problems: [
        'We were losing track of enquiries that came in on WhatsApp and phone calls. Now every enquiry has an owner and a next step.',
        'Our sales team kept their own spreadsheets, so I could never see the real pipeline. Now I review it in five minutes on Monday.',
        'Follow-ups depended on memory. Reminders and templates mean fewer customers fall through the cracks.',
        'We needed one place for GST-ready quotes and customer history before a call.',
        'Managing work across three branches was messy. Everyone now works from the same data.',
      ],
    },
    accounting: {
      likes: [
        (n, f) => `Setting up the ${lower(f)} feature took one afternoon, and it works the way our accountant expects. The ${n} support team answered on WhatsApp within the hour.`,
        (n, f) => `We moved from paper registers to ${n} and month-end closing now takes two days instead of a week. The ${lower(f)} feature alone saves our accounts team about an hour a day.`,
        (_, f) => `Clean screens, a fast mobile app, and our shop staff learned the ${lower(f)} feature without training. Pricing in dollars was clear up front.`,
        (_, f) => `Our CA logs in and sees the books without us emailing files. I use the ${lower(f)} feature every morning, and it rarely breaks.`,
        (_, f) => `Onboarding call was useful and they brought over our opening balances for free. The ${lower(f)} feature suits how a small Indian business works.`,
      ],
      dislikes: [
        (n) => `Branch-wise reports need a higher plan, and the export to Excel loses some formatting. ${n} could also explain its dollar pricing on our GST invoice better.`,
        () => 'Screens slow down once we have a few thousand invoices in a year. Some tax settings are hidden three menus deep.',
        () => 'Support is quick on weekdays but slow near the 20th, when GST returns are due. A Hindi interface would help our older staff.',
        () => 'Bank feeds work only with some banks, and the mobile app logs out too often.',
        () => 'Price went up after the first year. Editing many invoices at once is clumsy, so we still fix some entries by hand.',
      ],
      problems: [
        'We chased payments from memory and missed due dates. Now every unpaid invoice has a reminder.',
        'Our accounts lived in three spreadsheets, so I never knew the real cash position. Now I check it in five minutes on Monday.',
        'GST filing meant a week of back and forth with our CA. Now the returns come from the same data.',
        'We needed GST-ready invoices and stock in one place.',
        'Keeping accounts for three branches was messy. Everyone now works from the same books.',
      ],
    },
    'hr-payroll': {
      likes: [
        (n, f) => `Setting up the ${lower(f)} feature took one afternoon, and it fits the way our HR team actually runs. The ${n} support team answered on WhatsApp within the hour.`,
        (n, f) => `We moved from spreadsheets to ${n} and payroll now takes one day instead of four. The ${lower(f)} feature alone saves our HR team about an hour a day.`,
        (_, f) => `Clean screens, a fast employee app, and our supervisors learned the ${lower(f)} feature without training. Pricing in dollars was clear up front.`,
        (_, f) => `Salary slips go out on time and staff stopped calling HR about them. I check the ${lower(f)} feature first on payday, and it rarely breaks.`,
        (_, f) => `Onboarding call was useful and they brought over our employee records for free. The ${lower(f)} feature follows Indian rules without extra work.`,
      ],
      dislikes: [
        (n) => `Custom reports need a higher plan, and the export to Excel loses some formatting. ${n} could also explain its dollar pricing for GST invoices better.`,
        () => 'Screens slow down at month end, when everyone checks their payslip. Some leave rules are hidden three menus deep.',
        () => 'Support is quick on weekdays but slow on Saturdays, when our factory runs a full shift. A Hindi interface would help our older staff.',
        () => 'Connecting our biometric machines needed a paid add-on. The employee app logs out too often.',
        () => 'Price went up after the first year. Changing many salaries at once is clumsy, so we still fix some by hand.',
      ],
      problems: [
        'Attendance came from paper registers and was always disputed. Now everyone sees the same record.',
        'Payroll took four days of spreadsheet work every month. Now it takes one, with PF and ESI worked out.',
        'Leave requests went through WhatsApp and got lost. Now each request has an approver and a record.',
        'We needed payroll, attendance and statutory filings in one place.',
        'Managing staff across three sites was messy. Every site now works from the same records.',
      ],
    },
    helpdesk: {
      likes: [
        (n, f) => `Setting up the ${lower(f)} feature took one afternoon, and it fits the way our support team works. The ${n} team answered on WhatsApp within the hour.`,
        (n, f) => `We moved from a shared Gmail inbox to ${n} and no customer message goes unanswered now. The ${lower(f)} feature alone saves my team about an hour a day.`,
        (_, f) => `Clean screens, a fast mobile app, and new agents learned the ${lower(f)} feature without training. Pricing in dollars was clear up front.`,
        (_, f) => `I can see which tickets are close to missing their deadline. I use the ${lower(f)} feature every morning, and it rarely breaks.`,
        (_, f) => `Onboarding call was useful and they moved our old tickets across for free. The ${lower(f)} feature fits how Indian customers expect to reach support.`,
      ],
      dislikes: [
        (n) => `Custom reports need a higher plan, and the export to Excel loses some formatting. ${n} could also explain its dollar pricing for GST invoices better.`,
        () => 'Screens slow down when we have more than a few thousand open tickets. Some routing rules are hidden three menus deep.',
        () => 'Support is quick on weekdays but slow on Saturdays, which is our busiest day. A Hindi interface would help our older staff.',
        () => 'Call recording needed a paid add-on. The mobile app logs out too often.',
        () => 'Price went up after the first year. Closing many tickets at once is clumsy, so we still tidy some by hand.',
      ],
      problems: [
        'Customer messages came in on WhatsApp, email and phone, and some were never answered. Now every message is a ticket with an owner.',
        'I could never see how long customers waited for a reply. Now I review it in five minutes on Monday.',
        'Agents answered the same questions again and again. Help articles now answer many of them.',
        'We needed every customer conversation in one place before a call.',
        'Support across three teams was messy. Everyone now works from the same inbox.',
      ],
    },
    'marketing-agencies': {
      likes: [
        (n, f) => `Their work on ${lower(f)} matched our brand from the first month. The ${n} team answers on WhatsApp within the hour.`,
        (n, f) => `We moved from freelancers to ${n} and finally have one team that owns results. Their work on ${lower(f)} saves me about a day a month.`,
        (_, f) => `Clear plans, honest timelines, and their work on ${lower(f)} needed very few rounds of changes. Pricing in dollars was clear up front.`,
        (_, f) => `Weekly calls are short and useful. Their work on ${lower(f)} is what our customers notice first.`,
        (_, f) => `The kickoff workshop was useful and they studied our old campaigns before starting. Their work on ${lower(f)} fits how Indian buyers shop.`,
      ],
      dislikes: [
        (n) => `Work outside the agreed scope costs extra, and reports arrive a few days late. ${n} could also explain its dollar pricing for GST invoices better.`,
        () => 'Our account manager changed twice in a year, and each time we had to explain the brand again.',
        () => 'They are quick on weekdays but slow on Saturdays, which is our busiest day. Hindi content needed a separate writer.',
        () => 'Design files came in formats our printer could not use at first. Some changes took a week.',
        () => 'Price went up after the first year. Small changes still go through too many emails.',
      ],
      problems: [
        'Our ads were run by different freelancers and nobody owned the results. Now one team does.',
        'I could never see what our marketing spend brought in. Now I review it in five minutes on Monday.',
        'Launches depended on whoever was free that week. Now there is a calendar and a team behind it.',
        'We needed our brand to look as good online as the big names in our category.',
        'Marketing for three product lines was messy. Everything now runs from one plan.',
      ],
    },
    logistics: {
      likes: [
        (n, f) => `We use ${n} for ${lower(f)} and pickups are on time almost every week. Their team answers on WhatsApp within the hour.`,
        (n, f) => `We moved from local transporters to ${n} and finally know where every consignment is. Using them for ${lower(f)} alone saves my team about an hour a day.`,
        () => 'Clear rates, a simple tracking page, and drivers who call before they arrive. Prices in dollars were clear up front.',
        () => 'Proof of delivery shows up the same day, and damaged goods are rare.',
        () => 'The onboarding call was useful and they planned our first routes for free. Rates were fair for small towns too.',
      ],
      dislikes: [
        (n) => `Rates go up in the festive season, and invoices take a few days to arrive. ${n} could also explain its dollar pricing for GST invoices better.`,
        () => 'Pickups slip by a day when trucks are short in peak season. Some tracking updates come late.',
        () => 'Support is quick on weekdays but slow on Saturdays, which is our busiest day. A Hindi app would help our drivers.',
        () => 'Insurance for high-value goods costs extra. The tracking app logs out too often.',
        () => 'Price went up after the first year. Booking many consignments at once is clumsy, so we still book some by phone.',
      ],
      problems: [
        'Consignments went missing between transporters and nobody owned the problem. Now one company does.',
        'I could never see where our goods were on the road. Now I check every truck in five minutes.',
        'Small orders to smaller towns cost too much to ship. Part loads made them worth sending.',
        'We needed transport and storage from one company, on one invoice.',
        'Shipping from three warehouses was messy. Every dispatch now runs through the same system.',
      ],
    },
  };
  const TITLES = {
    software: {
      good: ['Finally a tool my team actually uses', 'Great value for a growing business', 'Simple, quick and well supported', 'Saves us hours every week', 'Does the basics really well'],
      mid: ['Good, but reports need work', 'Solid tool with a few rough edges', 'Useful, though pricing could be clearer'],
      low: ['Not right for a team our size', 'Support let us down', 'Too slow for daily use'],
    },
    service: {
      good: ['Finally a partner my team trusts', 'Great value for a growing business', 'Quick, careful and easy to reach', 'Saves us hours every week', 'Does the basics really well'],
      mid: ['Good, but reports need work', 'Solid partner with a few rough edges', 'Useful, though pricing could be clearer'],
      low: ['Not right for a business our size', 'Support let us down', 'Too slow for what we needed'],
    },
  } as const;

  /** Thumbs on 3 features, from the review's place and stars. Not drawn from rnd(), so every other sample value stays the same. */
  function thumbsFor(features: string[], k: number, rating: number): Record<string, boolean> {
    const out: Record<string, boolean> = {};
    for (let j = 0; j < Math.min(3, features.length); j++) {
      out[features[(k + j * 2) % features.length]!] = rating >= 4 ? (k + j) % 5 !== 0 : rating === 3 ? (k + j) % 2 === 0 : (k + j) % 4 === 0;
    }
    return out;
  }

  function ratingFor(bias: number): number {
    const r = Math.round(bias + (rnd() - 0.5) * 2.2);
    return Math.max(1, Math.min(5, r));
  }

  let reviewCount = 0;
  for (const [li, l] of LIST.entries()) {
    const id = uuidv7(now - (800 - li) * DAY);
    const attributes: ListingAttributes = { features: l.features, integrations: l.integrations, founded: l.founded, headOffice: `${l.city}, India`, teamSize: l.team, languages: ['English', 'Hindi'], supportHours: 'Mon to Sat, 9 am to 7 pm IST', city: l.city };
    await db.insert(listings).values({
      id, slug: l.slug, name: l.name, tagline: l.tagline, description: `${l.name} by ${l.company}. ${l.tagline}`, companyName: l.company,
      websiteDomain: l.domain, primaryCategoryId: catId.get(l.cat)!, type: l.type ?? 'software', attributes, logoColor: l.color,
      pricing: l.plans.length ? { plans: l.plans, checkedAt: new Date(now - 20 * DAY).toISOString() } : null,
      createdAt: new Date(now - (800 - li) * DAY), updatedAt: new Date(now - 30 * DAY),
    });

    const text = TEXT[l.cat];
    if (!text) throw new Error(`No sample review text for category ${l.cat}`);
    const titles = TITLES[l.type ?? 'software'];
    const place = LIST.filter((x) => x.cat === l.cat).indexOf(l);
    for (let k = 0; k < l.reviews; k++) {
      const author = userIds[(li * 7 + k * 3) % userIds.length]!;
      const authorIdx = userIds.indexOf(author);
      const rating = ratingFor(l.bias);
      const level = [1, 2, 2, 3][authorIdx % 4]!;
      const feature = pickOne(l.features);
      const part = (): number => (rnd() < 0.08 ? 0 : Math.max(1, Math.min(5, rating + Math.round((rnd() - 0.5) * 2))));
      const parts: PartRatings = { ease_of_use: part(), support: part(), value: part(), features: part(), setup: part() };
      const publishedAt = new Date(now - Math.floor(rnd() * 540 + 3) * DAY);
      const rid = uuidv7(publishedAt.getTime());
      const [, , industry, size] = companies[authorIdx % companies.length]!;
      await db.insert(reviews).values({
        id: rid, publicId: randomId(8), listingId: id, authorId: author, status: 'published',
        source: k % 9 === 4 ? 'invited' : k % 13 === 7 ? 'incentivized' : 'organic',
        rating, parts, needAnswers: answersFor(l.cat, place), featureThumbs: thumbsFor(l.features, k, rating), recommendScore: Math.min(10, rating * 2 + (rnd() < 0.5 ? 0 : -1)),
        title: rating >= 4 ? pickOne(titles.good) : rating === 3 ? pickOne(titles.mid) : pickOne(titles.low),
        likesText: pickOne(text.likes)(l.name, feature), dislikesText: pickOne(text.dislikes)(l.name), problemText: pickOne(text.problems),
        relationship: rnd() < 0.85 ? 'use_now' : 'used_before', usageDuration: pickOne(['6_12m', '1_2y', '2y_plus', '1_6m'] as const),
        usageFrequency: pickOne(['daily', 'daily', 'weekly'] as const), reviewerRole: pickOne(['owner', 'manager', 'user', 'admin'] as const),
        companySizeBand: size, industry, outsideReward: 'no', verificationLevel: level,
        proofMethod: level === 3 ? 'invoice' : level === 2 ? 'work_email' : null, displayName: reviewerNames[authorIdx]!.replace(/ (\S)\S*$/, ' $1.'),
        trustWeight: [0.5, 0.8, 1.0, 1.2][level]!, riskScore: Math.floor(rnd() * 15), helpfulCount: Math.floor(rnd() * 20),
        formSeconds: 300 + Math.floor(rnd() * 600), publishedAt, createdAt: new Date(publishedAt.getTime() - DAY), updatedAt: publishedAt,
      });
      await db.insert(reviewStatusHistory).values({ id: uuidv7(publishedAt.getTime()), reviewId: rid, fromStatus: 'in_review', toStatus: 'published', actorKind: 'system', at: publishedAt });
      reviewCount++;
    }
  }

  // ---- Businesses and links (the five /go/ cases) ------------------------------------------------
  const listingId = async (slug: string) => (await db.select({ id: listings.id }).from(listings).where(eq(listings.slug, slug)))[0]!.id;

  async function claim(slug: string, domain: string, company: string, ownerName: string) {
    const vid = uuidv7(now - 200 * DAY);
    const email = `${ownerName.split(' ')[0]!.toLowerCase()}@${domain}`;
    const uid = uuidv7(now - 200 * DAY);
    await db.insert(vendors).values({ id: vid, name: company, domain, verifiedAt: new Date(now - 200 * DAY), createdAt: new Date(now - 200 * DAY) });
    await db.insert(users).values({
      id: uid, emailHash: await deps.keys.hash('email', email), emailEnc: await deps.keys.encrypt(email), emailDomain: domain, displayName: ownerName,
      companyName: company, state: 'active', verificationLevel: 2, termsAcceptedAt: new Date(now - 200 * DAY),
    });
    await db.insert(vendorMembers).values({ vendorId: vid, userId: uid, role: 'owner', status: 'active' });
    await db.update(listings).set({ vendorId: vid, state: 'claimed', claimedAt: new Date(now - 200 * DAY), promises: (PROMISES[slug] ?? []).map((k) => needIds.get(k)!) }).where(eq(listings.slug, slug));
    return { email };
  }

  const owners = [
    await claim('patang-crm', 'patangcrm.example', 'Patang Labs', 'Riya Kapoor'),
    await claim('meghdoot-crm', 'meghdoot.example', 'Meghdoot Cloud', 'Arvind Menon'),
    await claim('saral-books', 'saralbooks.example', 'Saral Software', 'Jatin Shah'),
  ];

  const link = async (id: string, slug: string, purpose: 'visit_website' | 'pricing' | 'free_trial', url: string, status: 'active' | 'paused' | 'stopped' = 'active', sponsored = false) =>
    db.insert(outboundLinks).values({ id, listingId: await listingId(slug), purpose, url, status, sponsored });

  await link('lnk_PATNG1', 'patang-crm', 'visit_website', 'https://patangcrm.example/');            // proved: tagged 302
  await link('lnk_PATNG2', 'patang-crm', 'pricing', 'https://patangcrm.example/pricing');
  await link('lnk_SARAL1', 'saral-sales', 'visit_website', 'https://saralsales.example/');            // not proved: warning page
  await link('lnk_MEGHD1', 'meghdoot-crm', 'visit_website', 'https://www.meghdoot.example/crm', 'paused'); // website down
  await link('lnk_SBOOK1', 'saral-books', 'visit_website', 'https://saralbooks.example/', 'active', true); // sponsored: utm_medium=cpc
  await link('lnk_TAARA1', 'taara-crm', 'visit_website', 'https://taaracrm.example/', 'stopped');      // stopped

  for (const l of LIST) await refreshListingStats(deps, await listingId(l.slug));
  // The quarter's first Trust Maps, as the hourly job would build them.
  for (const c of await db.select({ id: categories.id }).from(categories)) await buildTrustMap(deps, c.id);
  return {
    categories: CATS.length,
    listings: LIST.length,
    reviews: reviewCount,
    ownerEmails: owners.map((o) => o.email),
    reviewerEmails: reviewerNames.map((full, i) => `${full.split(' ')[0]!.toLowerCase()}@${companies[i % companies.length]![1]}`),
  };
}
