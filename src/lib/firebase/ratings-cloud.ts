import { collection, onSnapshot, query, where, type DocumentData, type QueryDocumentSnapshot } from "firebase/firestore";
import { firebaseDb } from "@/lib/firebase/client";
import { ensureIdentities } from "@/lib/firebase/identity-cloud";
import { pendingRatingTasks, useRatings } from "@/lib/velio/ratings";

/**
 * Which of my finished jobs still wait for a rating. Three live queries the rules already allow:
 * the ratings I wrote (ratings.raterId == me), my completed jobs as customer and my completed jobs as worker.
 * velio-api writes the ratings; the app only reads its own.
 */

/** Returns the unsubscribe functions. */
export function watchRatings(uid: string): Array<() => void> {
  const database = firebaseDb();
  let rated = new Set<string>();
  let owned: QueryDocumentSnapshot<DocumentData>[] = [];
  let worked: QueryDocumentSnapshot<DocumentData>[] = [];
  const ready = { rated: false, owned: false, worked: false };
  const publish = () => {
    if (!ready.rated || !ready.owned || !ready.worked) return;
    const asJob = (item: QueryDocumentSnapshot<DocumentData>) => ({ id: item.id, data: item.data() });
    const tasks = pendingRatingTasks(uid, rated, owned.map(asJob), worked.map(asJob));
    useRatings.getState().setTasks(tasks);
    void ensureIdentities(tasks.map((task) => task.rateeId));
  };
  const quiet = () => undefined;
  useRatings.getState().reset();
  return [
    onSnapshot(
      query(collection(database, "ratings"), where("raterId", "==", uid)),
      (snap) => {
        rated = new Set(snap.docs.map((item) => item.id));
        ready.rated = true;
        publish();
      },
      quiet,
    ),
    onSnapshot(
      query(collection(database, "jobs"), where("ownerId", "==", uid), where("status", "==", "completed")),
      (snap) => {
        owned = snap.docs;
        ready.owned = true;
        publish();
      },
      quiet,
    ),
    onSnapshot(
      query(collection(database, "jobs"), where("workerId", "==", uid), where("status", "==", "completed")),
      (snap) => {
        worked = snap.docs;
        ready.worked = true;
        publish();
      },
      quiet,
    ),
  ];
}

