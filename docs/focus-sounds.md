# Focus sounds: what plays and why

Checked 2026-12-16. Code: `src/lib/needt3/focus.ts` (ids, groups, volume) and
`src/lib/needt3/focus-audio.ts` (the Web Audio graphs). Words shown to people:
`soundNotes` in `src/components/needt3/focus/strings.ts`.

## Licence

Every sound except the four lo-fi tracks is synthesised in the browser at run
time from `Math.random()` and Web Audio nodes. No recording, sample or third-
party audio is used, so there is nothing to license. The lo-fi tracks are CC0
1.0; their sources are in `public/focus-sounds/CREDITS.md`.

## The set and the evidence

Only steady noise for ADHD has solid evidence, and its effect is small. The
copy says so and does not promise focus.

| Id         | Shown as    | How it is made                                      | Evidence                                                                                                                                                                                                                                                                                                               |
| ---------- | ----------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `adhd`     | ADHD focus  | White noise, lowpass 12 kHz                         | Moderate, ADHD only. Meta-analysis, 13 studies: g = 0.249 for ADHD, g = -0.212 without ADHD. Nigg et al. 2024, _J Am Acad Child Adolesc Psychiatry_ 63(8):778-788, doi:10.1016/j.jaac.2023.12.014. Almost all studies used white noise.                                                                                |
| `pulse`    | Beta pulse  | Pink noise, amplitude pulsed at 16 Hz, depth ±35 %  | Weak to moderate, and extrapolated: beta-rate (16 Hz) modulation of music helped listeners with more ADHD symptoms. Woods et al. 2024, _Commun Biol_ 7:1376, doi:10.1038/s42003-024-07026-3 (authors employed by Brain.fm).                                                                                            |
| `brown`    | Brown noise | Leaky integrator over white noise                   | None for focus (no study in the meta-analysis above).                                                                                                                                                                                                                                                                  |
| `pink`     | Pink noise  | Paul Kellet's pinking filter                        | One study in the meta-analysis above.                                                                                                                                                                                                                                                                                  |
| `rainfall` | Rain        | Pink wash + random 5-20 ms drops, 400 Hz-8 kHz band | Nature vs urban sound improved directed attention once (Van Hedger et al. 2019, _Psychon Bull Rev_); natural sounds lower stress (Buxton et al. 2021, _PNAS_ 118(14), doi:10.1073/pnas.2013097118). Not shown for focus.                                                                                               |
| `stream`   | Stream      | Three drifting resonant bands over pink noise       | As rain; water sounds had the largest stress effect in Buxton et al. 2021.                                                                                                                                                                                                                                             |
| `waves`    | Waves       | Brown noise, lowpass and level swelling at ~11-16 s | As rain.                                                                                                                                                                                                                                                                                                               |
| `beta`     | Beta beats  | 200 Hz left, 216 Hz right (16 Hz binaural beat)     | Mixed. Meta-analysis g = 0.45 over 22 mixed-outcome studies (Garcia-Argibay et al. 2019, _Psychol Res_ 83:357-372, doi:10.1007/s00426-018-1066-8); entrainment not supported in 8 of 14 studies, never when masked by noise (Ingendoh et al. 2023, _PLOS ONE_ 18(5):e0286023). So it plays unmasked. Needs headphones. |

Left out: 40 Hz gamma stimulation (Alzheimer's research; no focus evidence in
healthy people) and white noise without a lowpass (harsh over a long session).

## Level

The ADHD studies ran near 77-80 dB, which a browser cannot calibrate. The
default volume (50 of 100) keeps the levels the sounds shipped with; the
settings tell people to stay below conversation level (NIOSH: at most 85 dBA
over 8 hours).
