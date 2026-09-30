import type { Metadata } from "next";
import { RequestForm } from "@/components/RequestForm";
import { todayInJerusalem } from "@/lib/dates";
import { requireRequesterUser } from "@/lib/session";

export const metadata: Metadata = { title: "בקשה חדשה" };

export default async function Page() {
  await requireRequesterUser();
  return (
    <>
      <h1>בקשה חדשה</h1>
      <p className="lead">יש למלא את כל השדות. הבקשה תועבר לאישור.</p>
      <RequestForm today={todayInJerusalem()} initialKey={crypto.randomUUID()} />
    </>
  );
}
