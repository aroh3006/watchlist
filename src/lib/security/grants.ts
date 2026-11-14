import { checkSecretChallenge, consumeSecretChallenge, issueSecretChallenge } from "./challenges";

/** One-time proof that password and second step both passed. Consumed by authorize(). */
export const issueLoginTicket = (userId: string) => issueSecretChallenge(userId, "LOGIN_TICKET");
export const consumeLoginTicket = (userId: string, raw: string) => consumeSecretChallenge(userId, "LOGIN_TICKET", raw);

/** A second step done inside a signed-in session. Stays valid for 10 minutes. */
export const issueStepUp = (userId: string) => issueSecretChallenge(userId, "STEP_UP");
export const checkStepUp = (userId: string, raw: string) => checkSecretChallenge(userId, "STEP_UP", raw);

/**
 * Lets the tab that just changed a security setting stay signed in after the
 * session version moves. Only the response to that change carries it. A stale
 * cookie without one stays dead.
 */
export const issueSessionPermit = (userId: string) => issueSecretChallenge(userId, "SESSION_ROTATE");
export const consumeSessionPermit = (userId: string, raw: string) => consumeSecretChallenge(userId, "SESSION_ROTATE", raw);
