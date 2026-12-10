import type { SVGProps } from 'react';

/** Line icons of the «Протокол» system (24×24 grid, 2px stroke, round caps), drawn from the design handoff. */
const PATHS = {
  check: ['M20 6 9 17l-5-5'],
  checkCircle: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18', 'm8.5 12.5 2.5 2.5 4.5-5'],
  clock: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18', 'M12 7v5l3 2'],
  triangle: ['M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0', 'M12 9v4', 'M12 17h.01'],
  info: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18', 'M12 11v5', 'M12 8h.01'],
  calendar: ['M4 6h16v14H4z', 'M4 10h16', 'M8 3v4', 'M16 3v4'],
  play: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18', 'M10 8.5v7l6-3.5z'],
  flag: ['M5 21V4h12l-2.5 4 2.5 4H5'],
  dot: ['M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6'],
  x: ['m6 6 12 12', 'm18 6-12 12'],
  xCircle: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18', 'm9 9 6 6', 'm15 9-6 6'],
  lock: ['M5 11h14v10H5z', 'M8 11V7a4 4 0 0 1 8 0v4'],
  pause: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18', 'M10 9v6', 'M14 9v6'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  globe: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18', 'M3 12h18', 'M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18'],
  flask: ['M9 3h6', 'M10 3v6L4.5 18.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3', 'M7 15h10'],
  bell: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.9 1.9 0 0 0 3.4 0'],
  arrowLeft: ['M19 12H5', 'm12 19-7-7 7-7'],
  arrowRight: ['M5 12h14', 'm12 5 7 7-7 7'],
  chevronDown: ['m6 9 6 6 6-6'],
  chevronRight: ['m9 6 6 6-6 6'],
  search: ['M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14', 'm20 20-4-4'],
  user: ['M12 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8', 'M4 21a8 8 0 0 1 16 0'],
  home: ['M4 10l8-6 8 6', 'M6 10v10h12V10'],
  building: ['M4 10l8-6 8 6', 'M6 10v9', 'M18 10v9', 'M3 21h18', 'M10 14h4'],
  gavel: ['m14 13-7.5 7.5a2.1 2.1 0 0 1-3-3L11 10', 'm16 16 6-6', 'm8 8 6-6', 'm9 7 8 8', 'm21 11-8-8'],
  wallet: ['M3 7h18v13H3z', 'M3 7l3-4h12l3 4', 'M16 14h2'],
  handshake: ['M4 12l4-4 4 3 4-3 4 4', 'M4 12l6 6 2-2 2 2 6-6'],
  list: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'],
  grid: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
  activity: ['M3 12h4l3-8 4 16 3-8h4'],
  money: ['M3 6h18v12H3z', 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6'],
  sigma: ['M18 4H6l6 8-6 8h12'],
  send: ['M22 2 11 13', 'M22 2 15 22l-4-9-9-4z'],
  users: ['M9 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8', 'M2 21a7 7 0 0 1 14 0', 'M16 4a4 4 0 0 1 0 8', 'M22 21a7 7 0 0 0-4-6.3'],
  scale: ['M12 3v18', 'M7 21h10', 'M5 7h14', 'm5 7-3 7a3 3 0 0 0 6 0z', 'm19 7-3 7a3 3 0 0 0 6 0z'],
  ban: ['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18', 'm5.6 5.6 12.8 12.8'],
  idCard: ['M3 5h18v14H3z', 'M8 9a2 2 0 1 0 0 4a2 2 0 1 0 0-4', 'M5.5 16a3 3 0 0 1 5 0', 'M14 10h4', 'M14 14h4'],
  file: ['M6 3h9l4 4v14H6z', 'M14 3v5h5', 'M9 13h6', 'M9 17h6'],
  landmark: ['M3 21h18', 'M5 21V11', 'M19 21V11', 'M9 21V11', 'M15 21V11', 'M12 3 3 9h18z'],
  settings: ['M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6', 'M12 2v3', 'M12 19v3', 'm4.9 4.9 2.1 2.1', 'm17 17 2.1 2.1', 'M2 12h3', 'M19 12h3', 'm4.9 19.1 2.1-2.1', 'm17 7 2.1-2.1'],
  shield: ['M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z', 'm9 12 2 2 4-4'],
  logout: ['M9 21H5V3h4', 'M16 17l5-5-5-5', 'M21 12H9'],
  refresh: ['M21 12a9 9 0 1 1-3-6.7L21 8', 'M21 3v5h-5'],
  plus: ['M12 5v14', 'M5 12h14'],
  wifiOff: ['m2 2 20 20', 'M8.5 16.5a5 5 0 0 1 7 0', 'M5 12.9a10 10 0 0 1 5.2-2.8', 'M19 12.9a10 10 0 0 0-2.3-1.6', 'M12 20h.01'],
  trophy: ['M8 21h8', 'M12 17v4', 'M7 4h10v5a5 5 0 0 1-10 0z', 'M7 6H4a3 3 0 0 0 3 4', 'M17 6h3a3 3 0 0 1-3 4'],
  // asset kinds (stage 9)
  car: ['M3 16v-3l2.5-5h13L21 13v3z', 'M3 13h18', 'M7 16a2 2 0 1 0 0 4a2 2 0 1 0 0-4', 'M17 16a2 2 0 1 0 0 4a2 2 0 1 0 0-4'],
  land: ['M3 20h18', 'm3 20 6-9 4 5 3-3.5L21 20', 'M17 4a2 2 0 1 0 0 4a2 2 0 1 0 0-4'],
  pie: ['M12 3a9 9 0 1 0 9 9h-9z', 'M15 3.5A9 9 0 0 1 20.5 9H15z'],
  briefcase: ['M3 7h18v13H3z', 'M8 7V4h8v3', 'M3 13h18', 'M11 13v2h2v-2'],
  certificate: ['M5 3h14v14H5z', 'M8 7h8', 'M8 11h8', 'M10 17v4l2-1.5 2 1.5v-4'],
  receipt: ['M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z', 'M9 8h6', 'M9 12h6', 'M9 16h3'],
  // stage 15: copy a requisite to the clipboard
  copy: ['M9 9h11v11H9z', 'M5 15H4V4h11v1'],
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, strokeWidth = 2, ...rest }: { name: IconName; size?: number; strokeWidth?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
