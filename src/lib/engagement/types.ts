export type EngagementCategory =
  | 'pokes'
  | 'messages'
  | 'messageRequests'
  | 'conversationExpiring'
  | 'conversationApproved'
  | 'nearby'
  | 'ridgits'
  | 'reEngagement'
  | 'marketing'
  /** Situationship Support call notices. Service messages, so only the main push switch applies. */
  | 'supportCalls'

export type EngagementPushType =
  | 'poke'
  | 'poke_reminder'
  | 'message'
  | 'message_request'
  | 'message_request_reminder'
  | 'message_request_declined'
  | 'conversation_expiring'
  | 'conversation_approved'
  | 'nearby_match'
  | 'ridgit_passed'
  | 'ridgit_mutual_unlock'
  | 're_engagement'
  | 'marketing'
  | 'support_call'
  | 'support_call_reminder'
  | 'support_call_booked'

export interface NotificationPreferences {
  pushEnabled: boolean
  pokes: boolean
  messages: boolean
  messageRequests: boolean
  conversationExpiring: boolean
  conversationApproved: boolean
  nearby: boolean
  ridgits: boolean
  reEngagement: boolean
  marketing: boolean
  /** "Activity you missed" emails. Turned off by the unsubscribe link in each one. */
  emailActivity: boolean
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  pushEnabled: true,
  pokes: true,
  messages: true,
  messageRequests: true,
  conversationExpiring: true,
  conversationApproved: true,
  nearby: true,
  ridgits: true,
  reEngagement: true,
  marketing: false,
  emailActivity: true,
}

export interface EngagementPushPayload {
  userId: string
  category: EngagementCategory
  type: EngagementPushType
  title: string
  body: string
  data?: Record<string, string>
  collapseKey?: string
}
