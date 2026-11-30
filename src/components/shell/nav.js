import {
  IconBox,
  IconBuilding,
  IconDashboard,
  IconHistory,
  IconIdCard,
  IconLayers,
  IconPurchase,
  IconSales,
  IconSettings,
  IconUsers,
} from '../icons.jsx';

// Single source for the sidebar, breadcrumbs and global search.
export const REPORT_NAV = [
  { key: 'dashboard', to: '/owner', end: true, icon: IconDashboard },
  { key: 'sales', to: '/owner/sales', icon: IconSales },
  { key: 'purchases', to: '/owner/purchases', icon: IconPurchase },
  { key: 'orders', to: '/owner/orders', icon: IconBox },
  { key: 'materials', to: '/owner/materials', icon: IconLayers },
  { key: 'wages', to: '/owner/wages', icon: IconIdCard },
  { key: 'workers', to: '/owner/workers', icon: IconUsers },
  { key: 'stages', to: '/owner/stages', icon: IconLayers },
  { key: 'audit', to: '/owner/audit', icon: IconHistory },
  { key: 'data', to: '/owner/data', icon: IconSettings },
];

export const SETUP_NAV = [
  { key: 'business', to: '/owner/setup/business', icon: IconBuilding },
  { key: 'products', to: '/owner/setup/products', icon: IconBox },
  { key: 'workers', to: '/owner/setup/workers', icon: IconIdCard },
];

export const SETUP_ICON = IconSettings;

/** Every page with its section + label, for breadcrumbs and search. */
export function allPages(t) {
  return [
    ...REPORT_NAV.map((n) => ({ ...n, section: t.nav.reports, label: t.nav[n.key] })),
    ...SETUP_NAV.map((n) => ({ ...n, section: t.nav.setup, label: t.setupSteps[n.key].title })),
  ];
}

export function pageFor(pathname, t) {
  const path = pathname.replace(/\/+$/, '') || '/';
  return allPages(t).find((p) => p.to === path) ?? allPages(t)[0];
}
