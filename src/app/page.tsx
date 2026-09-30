import { redirect } from "next/navigation";
import { currentUser } from "@/lib/session";

export default async function Home() {
  const u = await currentUser();
  redirect(!u ? "/login" : u.role === "admin" ? "/admin" : "/new");
}
