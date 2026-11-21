export interface SpecialLogo {
  name: string;
  date: string;
  until?: string;
  url: string;
}

const CDN = 'https://cdn.quietterminal.co.uk/press-materials';

export const DEFAULT_LOGO = `${CDN}/logo/QTILogo-1024.png`;

export const SPECIAL_LOGOS: SpecialLogo[] = [
  { name: 'A4E0C3', date: '06-27', url: `${CDN}/logo-special/QTILogo-A4E0C3.png` },
  { name: '00A19B', date: '08-11', url: `${CDN}/logo-special/QTILogo-00A19B.png` },
  { name: '6D0808', date: '07-14', url: `${CDN}/logo-special/QTILogo-6D0808.png` },
  { name: 'Christmas', date: '12-01', until: '12-27', url: `${CDN}/logo-special/QTILogo-Christmas-1024.png` },
  { name: 'Halloween', date: '10-31', url: `${CDN}/logo-special/QTILogo-Halloween-1024.png` },
  { name: 'Pride', date: '06-01', until: '06-30', url: `${CDN}/logo-special/QTILogo-Pride-1024.png` },
  { name: 'Inverted', date: '02-25', url: `${CDN}/logo-inverted/QTILogo-Inverted-1024.png` },
  { name: 'Black & white', date: '05-11', url: `${CDN}/logo-bw/QTILogo-BW-1024.png` },
];

export interface ChosenLogo {
  name: string;
  url: string;
}

const MMDD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function validateCalendar(list: SpecialLogo[] = SPECIAL_LOGOS): void {
  for (const e of list) {
    if (!MMDD.test(e.date)) throw new Error(`logo "${e.name}": date "${e.date}" must be MM-DD`);
    if (e.until !== undefined && !MMDD.test(e.until)) throw new Error(`logo "${e.name}": until "${e.until}" must be MM-DD`);
    if (!/^https:\/\//.test(e.url)) throw new Error(`logo "${e.name}": url must be https`);
  }
}

function matches(e: SpecialLogo, today: string): boolean {
  const until = e.until ?? e.date;
  return e.date <= until ? today >= e.date && today <= until : today >= e.date || today <= until;
}

export function logoFor(month: number, day: number, list: SpecialLogo[] = SPECIAL_LOGOS, fallback = DEFAULT_LOGO): ChosenLogo {
  const today = `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const hit = list.find((e) => matches(e, today));
  return hit ? { name: hit.name, url: hit.url } : { name: 'Default', url: fallback };
}
