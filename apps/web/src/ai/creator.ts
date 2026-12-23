import { currentUser } from "../backend/supabase";

/** Whether this is a content creator: signed in, the same as for every ✎ on a
 * public Book, or somebody running the app from its source. */
export async function isCreator(): Promise<boolean> {
  return import.meta.env.DEV || (await currentUser()) !== null;
}
