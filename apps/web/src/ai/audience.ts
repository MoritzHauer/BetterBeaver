import { currentUser } from "../backend/supabase";

/** Who is using the app. Each may use what the ones before it may. A creator
 * is signed in, the same as for every ✎ on a public Book; a developer runs
 * the app from its source. */
const AUDIENCES = ["learner", "creator", "developer"] as const;
export type Audience = (typeof AUDIENCES)[number];

export async function audience(): Promise<Audience> {
  if (import.meta.env.DEV) {
    return "developer";
  }
  return (await currentUser()) === null ? "learner" : "creator";
}

export const mayUse = (who: Audience, needed: Audience): boolean =>
  AUDIENCES.indexOf(who) >= AUDIENCES.indexOf(needed);
