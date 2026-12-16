import { z } from 'zod';
import { AnswerModeZ, uuid } from './api';

export const REALTIME_DELETION_PATH = '/internal/account-deletions';
const subject = { userId: uuid, lockId: uuid };
const room = { ...subject, kind: z.literal('ROOM'), ref: uuid };
const queue = { ...subject, kind: z.literal('QUEUE'), ref: AnswerModeZ };

export const RealtimeDeletionNoticeZ = z.discriminatedUnion('kind', [z.strictObject(room), z.strictObject(queue)]);
export const RealtimeDeletionAckZ = z.discriminatedUnion('kind', [
  z.strictObject({ ...room, status: z.literal('REVOKED') }),
  z.strictObject({ ...queue, status: z.literal('REVOKED') }),
]);
