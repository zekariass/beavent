// The page a team invitation link opens (B1/W1): /{lang}/invitations/accept?token=…
export const teamInvitationsEn = {
  "invite.page.title": "Join {business} on Beavent",
  "invite.page.body": "{name} invited you to join the team as {role}.",
  "invite.page.bodyNoName": "You're invited to join the team as {role}.",
  "invite.page.sentTo": "Sent to {contact}. Open until {date}.",
  "invite.page.signIn": "Sign in with {contact} to answer.",
  "invite.page.accept": "Accept and join",
  "invite.page.decline": "Decline",
  "invite.page.appOnly":
    "This role works at the door: after you join, open the Beavent Business app on your phone and sign in with the same number.",
  "invite.decline.title": "Decline this invitation?",
  "invite.decline.body": "The link stops working. {business} can invite you again later.",
  "invite.decline.confirm": "Decline",
  "invite.decline.back": "Go back",
  "invite.wrongAccount.title": "This invitation is for someone else",
  "invite.wrongAccount.body":
    "It was sent to {contact}, and you're signed in with another number or email. Sign out, then sign in with the one it was sent to.",
  "invite.wrongAccount.signOut": "Sign out",
  "invite.expired.title": "This invitation has run out",
  "invite.expired.body": "Ask {business} to send you a new one.",
  "invite.revoked.title": "This invitation was cancelled",
  "invite.revoked.body":
    "{business} cancelled it, or the business is no longer on Beavent. Ask them if you think this is a mistake.",
  "invite.accepted.title": "This invitation was already accepted",
  "invite.accepted.body": "If it was you, sign in to Beavent for business.",
  "invite.accepted.signIn": "Sign in",
  "invite.member.title": "You're on the team at {business}",
  "invite.member.open": "Open the business console",
  "invite.member.app":
    "Your work is at the door: open the Beavent Business app on your phone and sign in with this number.",
  "invite.declined.title": "You declined this invitation",
  "invite.declined.body": "The link no longer works. {business} can invite you again.",
  "invite.missing.title": "This link doesn't work",
  "invite.missing.body":
    "Check that you opened the whole link from the message, or ask the business for a new invitation.",
  "invite.error.answer": "We couldn't answer the invitation. Check your connection and try again.",
  "invite.error.limit": "Too many tries. Wait a while and try again.",
  "invite.error.load": "We couldn't open the invitation. Check your connection and try again.",
  "invite.error.retry": "Try again",
} as const;
