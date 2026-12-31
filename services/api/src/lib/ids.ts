export const newId = (): string => crypto.randomUUID();

/** Lets a request id be compared as uuid, so the lookup uses the primary key; text that is no uuid finds nobody. */
export const isUuid = (v: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
