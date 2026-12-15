// เลขเวอร์ชัน (ใส่ตอน build จาก vite.config.js) · ทดสอบด้วย node จะได้ "dev"
export const APP_VERSION = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "dev";
export const APP_BUILT = typeof __APP_BUILT__ !== "undefined" ? __APP_BUILT__ : "";
export const VERSION_TEXT = `เวอร์ชัน ${APP_VERSION}${APP_BUILT ? ` · ${APP_BUILT}` : ""}`;
