/**
 * The keep-alive of a room socket, answered by the platform itself while the room's Durable Object sleeps. A PING frame
 * wakes the object; four of them a minute from every player kept a waiting lobby awake, and billed, all the time.
 */
export const WS_KEEPALIVE = { ask: 'ping', answer: 'pong' } as const;
