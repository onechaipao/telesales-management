// โลโก้ TSM: โทรศัพท์โทรออก (ทีม Telesale โทรออกอย่างเดียว) บนพื้นเขียวอมฟ้า — ชุดเดียวกับ public/favicon.svg
export default function TsmLogo({ size = 34 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-label="TSM" role="img" style={{ display: "block", flexShrink: 0 }}>
      <defs><linearGradient id="tsm-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#14B8A6" /><stop offset="1" stopColor="#0F766E" /></linearGradient></defs>
      <rect width="64" height="64" rx="15" fill="url(#tsm-g)" />
      <g transform="translate(14 14) scale(1.5)" fill="none" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="22 8 22 2 16 2" /><line x1="16" x2="22" y1="8" y2="2" />
        <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
      </g>
    </svg>
  );
}
