# BOOK-12: Reject bookings in the past

**Risk:** low

## Goal
The booking API must not accept appointments that start in the past.

## Context
`src/services/bookings.ts` → `createBooking()`. Bug report: a customer booked yesterday at 9am by mistake.

## Acceptance criteria
- [ ] `POST /bookings` with `start` earlier than now returns 422 with `{ error: "start_in_past" }`.
- [ ] A booking starting 1 minute in the future still succeeds (201).
- [ ] "Now" is injectable in `createBooking()` so tests don't depend on the clock.

## Out of scope
- Time zone handling per tenant (BOOK-15).

## Test plan
- Unit tests in `src/services/bookings.test.ts` with a fixed clock.
- One Supertest case for the 422 response.
