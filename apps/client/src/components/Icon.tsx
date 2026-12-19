/** Horizon line icons: 24px grid, 1.5px stroke, round caps. Drawn for this app. */
const P: Record<string, string> = {
  home: "M4 11.5 12 5l8 6.5M6.5 10v9h11v-9",
  tasks: "M9 6h11M9 12h11M9 18h11M4.5 6.2l.9.9 1.6-1.9M4.5 12.2l.9.9 1.6-1.9M4.5 18.2l.9.9 1.6-1.9",
  today: "M12 4v2M12 18v2M4 12h2M18 12h2M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z",
  calendar: "M5 7h14v12H5zM5 10.5h14M9 4.5v4M15 4.5v4",
  routine: "M4 7h16M4 12h16M4 17h16M8 5v4M14 10v4M11 15v4",
  week: "M5 6h14v13H5zM5 10h14M9 13h2M13 13h2M9 16h2",
  deadlines: "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM12 12l3-5M12 12m-1 0a1 1 0 1 0 2 0 1 1 0 0 0-2 0",
  "free-time": "M4 15c2.5-4 5.5-6 8-6s5.5 2 8 6M7 19h10",
  focus: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  study: "M4 6.5 12 4l8 2.5-8 2.5-8-2.5ZM7 8v5c0 1.5 2.2 3 5 3s5-1.5 5-3V8M20 6.5V12",
  play: "M8 5.5v13l11-6.5-11-6.5Z",
  pause: "M8 5v14M16 5v14",
  habits: "M5 17c3 0 3-10 7-10s4 10 7 10",
  analytics: "M5 19V11M10 19V6M15 19v-5M20 19V9",
  completed: "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM8.5 12.2l2.3 2.3 4.7-5",
  "brain-dump": "M6 15.5a4.5 4.5 0 0 1 1-8.9 5 5 0 0 1 9.6 1.2A3.8 3.8 0 0 1 17 15.5H6ZM9 19h6",
  notifications: "M7 16V11a5 5 0 0 1 10 0v5l1.5 2h-13L7 16ZM10.5 20.5h3",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4 18 18M6 18l1.6-1.6M16.4 7.6 18 6",
  devices: "M4 6h12v9H4zM2.5 18h15M18 9h3.5v10H18z",
  design: "M12 4a8 8 0 1 0 0 16c1 0 1.5-.7 1.5-1.5 0-1.3 1-2 2-2H18a2 2 0 0 0 2-2A8 8 0 0 0 12 4ZM8 11h.01M11 8h.01M15 8.5h.01",
  plus: "M12 5v14M5 12h14",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-4-4",
  close: "M6 6l12 12M18 6 6 18",
  check: "M5 12.5 10 17l9-10",
  trash: "M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12",
  archive: "M4 6h16v4H4zM6 10v9h12v-9M10 14h4",
  link: "M10 14a4 4 0 0 0 5.7 0l2.8-2.8a4 4 0 0 0-5.7-5.7L11.5 7M14 10a4 4 0 0 0-5.7 0l-2.8 2.8a4 4 0 0 0 5.7 5.7L12.5 17",
  repeat: "M17 4l3 3-3 3M20 7H9a5 5 0 0 0-5 5M7 20l-3-3 3-3M4 17h11a5 5 0 0 0 5-5",
  bell: "M7 16V11a5 5 0 0 1 10 0v5l1.5 2h-13L7 16Z",
  lock: "M7 11h10v8H7zM9 11V8a3 3 0 0 1 6 0v3",
  undo: "M9 7 5 11l4 4M5 11h9a5 5 0 0 1 0 10h-2",
  download: "M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14",
  upload: "M12 15V4M7.5 8.5 12 4l4.5 4.5M5 19h14",
  speak: "M5 10v4h3l4 3.5v-11L8 10H5ZM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11",
};

export function Icon({ name, size = 22, label }: { name: string; size?: number; label?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path d={P[name] ?? P.design} />
    </svg>
  );
}
