import { BlockingMode } from "@prisma/client";
import { z } from "zod";

import {
  BLOCKING_LIST_MAX,
  BLOCKING_PROFILES_MAX,
  BUNDLE_ID,
  normalizeSite,
} from "@/lib/blocking-site";

export { BLOCKING_LIST_MAX, BLOCKING_PROFILES_MAX, normalizeSite };

function uniqueList(values: string[]): string[] {
  return [...new Set(values)].slice(0, BLOCKING_LIST_MAX);
}

const siteList = z
  .array(z.string().max(253))
  .max(BLOCKING_LIST_MAX)
  .transform((values, ctx) => {
    const out: string[] = [];
    for (const value of values) {
      const host = normalizeSite(value);
      if (!host) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Not a site: ${value}`,
        });
        return z.NEVER;
      }
      out.push(host);
    }
    return uniqueList(out);
  });

const appList = z
  .array(z.string().trim().max(255).regex(BUNDLE_ID, "Not a bundle id"))
  .max(BLOCKING_LIST_MAX)
  .transform(uniqueList);

const keywordList = z
  .array(z.string().trim().min(1).max(80))
  .max(BLOCKING_LIST_MAX)
  .transform((values) => uniqueList(values.map((v) => v.toLowerCase())));

const idList = z
  .array(z.string().min(1).max(64))
  .max(BLOCKING_LIST_MAX)
  .transform(uniqueList);

export const blockingProfileFields = {
  name: z.string().trim().min(1).max(80),
  sites: siteList,
  apps: appList,
  mode: z.nativeEnum(BlockingMode),
  onFocusSession: z.boolean(),
  eventKeywords: keywordList,
  calendarFeedIds: idList,
  projectIds: idList,
  enabled: z.boolean(),
};

export const blockingProfileCreateSchema = z.object({
  name: blockingProfileFields.name,
  sites: blockingProfileFields.sites.default([]),
  apps: blockingProfileFields.apps.default([]),
  mode: blockingProfileFields.mode.default(BlockingMode.BLOCKLIST),
  onFocusSession: blockingProfileFields.onFocusSession.default(false),
  eventKeywords: blockingProfileFields.eventKeywords.default([]),
  calendarFeedIds: blockingProfileFields.calendarFeedIds.default([]),
  projectIds: blockingProfileFields.projectIds.default([]),
  enabled: blockingProfileFields.enabled.default(true),
});

export const blockingProfileUpdateSchema = z
  .object(blockingProfileFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, "Nothing to change");

export type BlockingProfileCreate = z.infer<typeof blockingProfileCreateSchema>;
export type BlockingProfileUpdate = z.infer<typeof blockingProfileUpdateSchema>;

/** The fields a profile is returned with, everywhere. */
export const blockingProfileSelect = {
  id: true,
  name: true,
  sites: true,
  apps: true,
  mode: true,
  onFocusSession: true,
  eventKeywords: true,
  calendarFeedIds: true,
  projectIds: true,
  enabled: true,
  createdAt: true,
  updatedAt: true,
} as const;
