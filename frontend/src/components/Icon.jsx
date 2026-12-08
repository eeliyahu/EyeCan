const paths = {
  chat: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l2-4A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8 10h8M8 14h5"/>',
  food: '<path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v19M20 3c-4 3-5 7-5 11h5M20 3v19"/>',
  water: '<path d="M5 3h14l-2 18H7L5 3ZM6 10c4-3 8 3 12 0"/>',
  bed: '<path d="M3 18V5M3 14h18v7M3 18h18M7 14V9h5v5M12 10h6a3 3 0 0 1 3 3v1"/>',
  toilet: '<path d="M5 3h8v8H5zM4 11h16v2a6 6 0 0 1-6 6h-1v2H8v-2h2l-2-2a6 6 0 0 1-4-6v-1ZM7 6h4"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18M2 12s3-5 7-7M13 5c5 0 9 7 9 7s-1 2-4 4M6 8c-2 2-4 4-4 4s4 7 10 7c1 0 3-.5 4-1"/>',
  sound: '<path d="M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14"/>',
  mute: '<path d="M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6"/>',
  settings: '<path d="M9.5 3.5 10 2h4l.5 1.5.4 1.4 1.4.8 1.5-.4 1.5-.4 2 3.5-1.1 1.1-1 1v1.6l1 1 1.1 1.1-2 3.5-1.5-.4-1.5-.4-1.4.8-.4 1.4L14 22h-4l-.5-1.5-.4-1.4-1.4-.8-1.5.4-1.5.4-2-3.5 1.1-1.1 1-1v-1.6l-1-1-1.1-1.1 2-3.5 1.5.4 1.5.4 1.4-.8z"/><circle cx="12" cy="12" r="3.2"/>',
  moon: '<path d="M20.9 13.3A9 9 0 0 1 10.7 3.1a9 9 0 1 0 10.2 10.2Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  backspace: '<path d="M9 5h12v14H9l-7-7 7-7ZM12 9l6 6m0-6-6 6"/>',
  up: '<path d="m5 15 7-7 7 7"/>',
  down: '<path d="m5 9 7 7 7-7"/>',
};

export function Icon({ name }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: paths[name] }}
    />
  );
}
