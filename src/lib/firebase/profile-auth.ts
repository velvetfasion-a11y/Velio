import { onIdTokenChanged, type Auth, type User } from "firebase/auth";

export function onUserChanged(auth: Auth, callback: (user: User | null) => void) {
  return onIdTokenChanged(auth, callback);
}
