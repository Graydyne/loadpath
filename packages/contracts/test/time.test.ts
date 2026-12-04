import { describe, expect, it } from "vitest"
import { formatClockTime, formatDateTime, formatTime, isSameDay } from "../src"

/*
 * Times in the person's own locale, zone and 12- or 24-hour clock. The system decides all three;
 * these tests pin them so the wording is checked in both clock styles.
 */

const US = { locale: "en-US", timeZone: "America/New_York" } as const
const GB = { locale: "en-GB", timeZone: "Europe/London" } as const

// 3 Dec 2026, 21:11 in New York is 02:11 on 4 Dec in UTC: the day is the zone's, not UTC's.
const now = new Date("2026-12-04T02:30:00Z")
const tonight = new Date("2026-12-04T02:11:00Z")
const lastNight = new Date("2026-12-03T02:11:00Z")
const older = new Date("2026-12-01T14:05:00Z")
const lastYear = new Date("2025-12-01T14:05:00Z")

describe("formatTime", () => {
  it("shows today as a time, in a 12-hour clock for en-US", () => {
    expect(formatTime(tonight, now, US)).toBe("9:11 PM")
  })

  it("shows today in a 24-hour clock for en-GB", () => {
    expect(formatTime(new Date("2026-12-03T21:11:00Z"), new Date("2026-12-03T22:00:00Z"), GB)).toBe(
      "21:11",
    )
  })

  it("says yesterday across the midnight of the person's zone", () => {
    expect(formatTime(lastNight, now, US)).toBe("yesterday at 9:11 PM")
    // Five minutes before New York's midnight, seen just after it.
    const beforeMidnight = new Date("2026-12-04T04:55:00Z")
    const afterMidnight = new Date("2026-12-04T05:05:00Z")
    expect(formatTime(beforeMidnight, afterMidnight, US)).toBe("yesterday at 11:55 PM")
    expect(formatTime(new Date("2026-12-02T23:00:00Z"), new Date("2026-12-03T09:00:00Z"), GB)).toBe(
      "yesterday at 23:00",
    )
  })

  it("names the day for older times, and the year when it is not this one", () => {
    expect(formatTime(older, now, US)).toBe("Dec 1 at 9:05 AM")
    expect(formatTime(older, now, GB)).toBe("1 Dec at 14:05")
    expect(formatTime(lastYear, now, US)).toBe("Dec 1, 2025 at 9:05 AM")
  })

  it("returns the input of a time it cannot read", () => {
    expect(formatTime("not a time", now, US)).toBe("not a time")
  })
})

describe("formatDateTime and formatClockTime", () => {
  it("give the full date, or the clock alone, in the person's style", () => {
    expect(formatDateTime(older, US)).toBe("Dec 1, 2026 at 9:05 AM")
    expect(formatDateTime(older, GB)).toBe("1 Dec 2026 at 14:05")
    expect(formatClockTime(older, US)).toBe("9:05 AM")
    expect(formatClockTime(older, GB)).toBe("14:05")
  })

  it("compare calendar days in the person's zone", () => {
    expect(isSameDay(tonight, new Date("2026-12-03T15:00:00Z"), US)).toBe(true)
    expect(isSameDay(tonight, new Date("2026-12-03T15:00:00Z"), GB)).toBe(false)
  })
})
