import type { RequestStatus, SyncStatus } from "./requests";

export const STATUS_LABEL: Record<RequestStatus, string> = {
  pending: "ממתינה לאישור",
  accepted: "אושרה",
  declined: "נדחתה",
};

export const SYNC_LABEL: Record<SyncStatus, string> = {
  pending: "ממתינה לסנכרון ליומן",
  synced: "נוספה ליומן",
  failed: "הסנכרון ליומן נכשל",
};

export const SYNC_ERROR_TEXT: Record<string, string> = {
  auth_revoked: "הגישה לחשבון Google בוטלה או פגה. יש לחבר מחדש את החשבון בהגדרות היומן.",
  calendar_not_found: "היומן שנבחר בעת האישור לא נמצא.",
  calendar_forbidden: "אין הרשאת כתיבה ליומן שנבחר.",
  rate_limited: "Google הגביל זמנית את קצב הבקשות. יתבצע ניסיון חוזר אוטומטי.",
  network: "שגיאת תקשורת עם Google. יתבצע ניסיון חוזר אוטומטי.",
  rejected: "Google דחה את הבקשה ליצירת האירוע.",
};

export interface Notice {
  kind: "success" | "error" | "warning";
  text: string;
}

/** Flash messages are selected by code from a fixed table; arbitrary query text is never rendered. */
export const NOTICES: Record<string, Notice> = {
  accepted_synced: { kind: "success", text: "הבקשה אושרה והאירוע נוסף ליומן." },
  accepted_unsynced: {
    kind: "warning",
    text: "הבקשה אושרה, אך האירוע עדיין לא אושר ביומן Google. ניתן לראות את הסטטוס ולנסות שוב בהמשך העמוד.",
  },
  accepted_busy: { kind: "warning", text: "הבקשה אושרה. הסנכרון ליומן מתבצע כעת." },
  declined: { kind: "success", text: "הבקשה נדחתה." },
  already_processed: { kind: "error", text: "הבקשה כבר טופלה ולא ניתן לטפל בה שוב." },
  calendar_not_ready: { kind: "error", text: "לא ניתן לאשר בקשות לפני חיבור Google ובחירת יומן. ניתן להגדיר זאת במסך הגדרות היומן." },
  not_found: { kind: "error", text: "הבקשה לא נמצאה." },
  invalid: { kind: "error", text: "הקלט אינו תקין." },
  rate_limited: { kind: "error", text: "בוצעו יותר מדי פעולות. יש להמתין מעט ולנסות שוב." },
  retry_synced: { kind: "success", text: "האירוע נוסף ליומן." },
  retry_failed: { kind: "error", text: "הסנכרון ליומן נכשל שוב. הבקשה נשארת מאושרת." },
  retry_busy: { kind: "warning", text: "סנכרון כבר מתבצע לבקשה זו. יש לרענן בעוד רגע." },
  not_failed: { kind: "error", text: "אין סנכרון כושל לנסות שוב." },
  forbidden: { kind: "error", text: "אין הרשאה לבצע פעולה זו." },
  connected: { kind: "success", text: "חשבון Google חובר. יש לבחור יומן יעד." },
  connect_denied: { kind: "error", text: "החיבור ל-Google בוטל או לא אושר." },
  connect_failed: { kind: "error", text: "החיבור ל-Google נכשל. יש לנסות שוב." },
  disconnected: { kind: "success", text: "חשבון Google נותק." },
  calendar_selected: { kind: "success", text: "יומן היעד נשמר. בקשות שכבר אושרו ימשיכו להיכתב ליומן שנבחר בעת האישור." },
  calendar_invalid: { kind: "error", text: "היומן שנבחר אינו זמין לכתיבה." },
  google_error: { kind: "error", text: "לא ניתן לתקשר עם Google כעת. אם הגישה בוטלה, יש לחבר מחדש." },
};

export function authErrorText(code: string): string {
  switch (code) {
    case "invalid_email":
      return "כתובת האימייל אינה תקינה";
    case "weak_password":
      return "הסיסמה חייבת להכיל בין 8 ל-128 תווים";
    case "email_taken":
      return "כתובת האימייל כבר רשומה";
    case "rate_limited":
      return "יותר מדי ניסיונות. יש להמתין ולנסות שוב מאוחר יותר";
    default:
      return "אימייל או סיסמה שגויים";
  }
}
