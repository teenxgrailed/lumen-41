import { z } from "zod";

/**
 * "Where did you find Needt?": one optional question on Home. The answer stays
 * in our database; it is never sent to analytics or an outside service.
 */

export const FOUND_US_CHOICES = [
  { id: "ai", label: "Claude or another AI" },
  { id: "google", label: "Google search" },
  { id: "reddit", label: "Reddit" },
  { id: "x", label: "X" },
  { id: "video", label: "YouTube or TikTok" },
  { id: "github", label: "GitHub" },
  { id: "friend", label: "A friend" },
  { id: "other", label: "Other" },
] as const;

export type FoundUsChoice = (typeof FOUND_US_CHOICES)[number]["id"];

export const FOUND_US_IDS = FOUND_US_CHOICES.map((c) => c.id) as [
  FoundUsChoice,
  ...FoundUsChoice[],
];

export const FOUND_US_TEXT_MAX = 80;

export const foundUsRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("seen") }).strict(),
  z.object({ action: z.literal("skip") }).strict(),
  z
    .object({
      action: z.literal("answer"),
      choice: z.enum(FOUND_US_IDS),
      text: z.string().trim().max(FOUND_US_TEXT_MAX).optional(),
    })
    .strict()
    .refine((v) => v.choice === "other" || !v.text, {
      message: "Text goes with Other only",
      path: ["text"],
    }),
]);

export type FoundUsRequest = z.infer<typeof foundUsRequestSchema>;
