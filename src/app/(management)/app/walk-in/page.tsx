import { redirect } from "next/navigation";

/** Walk-in and New booking are one screen now (29 Dec): old links and bookmarks land on it. */
export default function WalkInPage() {
  redirect("/app/reservations/new");
}
