import { z } from 'zod'

const isoTime = z.string().trim().refine((value) => !Number.isNaN(Date.parse(value)), 'Pick a valid time.')
const hexColor = z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #D8EDDF.')

export const supportBookingBodySchema = z.object({
  coachId: z.string().trim().min(1).max(60),
  startTime: isoTime,
  timezone: z.string().trim().min(1).max(64).optional(),
  /** The member accepted the "this is not therapy" notice shown before booking. */
  acknowledgedNotTherapy: z.boolean().optional(),
})

export const supportRescheduleBodySchema = z.object({ startTime: isoTime })

export const opsCoachCreateBodySchema = z.object({
  firstName: z.string().trim().min(1).max(40),
  bio: z.string().trim().max(600).optional(),
})

export const opsCoachUpdateBodySchema = z.object({
  firstName: z.string().trim().min(1).max(40).optional(),
  bio: z.string().trim().max(600).optional(),
  active: z.boolean().optional(),
  order: z.number().int().min(0).max(1000).optional(),
  coachEmail: z.union([z.string().trim().email(), z.literal('').transform(() => null), z.null()]).optional(),
  avatarBackgroundHex: hexColor.optional(),
  avatarForegroundHex: hexColor.optional(),
})

export const opsCalendlyConnectBodySchema = z.object({
  token: z.string().trim().min(20),
  eventTypeUri: z.string().trim().url().optional(),
})

export const opsGrantCreditBodySchema = z.object({
  email: z.string().trim().email(),
  amount: z.number().int().min(1).max(10),
})

export const opsBookingActionBodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('reschedule'), startTime: isoTime }),
  z.object({
    action: z.literal('cancel'),
    reason: z.string().trim().max(300).optional(),
    returnCredit: z.boolean().optional(),
  }),
  z.object({ action: z.literal('allow_reschedule') }),
  z.object({ action: z.literal('mark'), outcome: z.enum(['completed', 'no_show', 'confirmed']) }),
])
