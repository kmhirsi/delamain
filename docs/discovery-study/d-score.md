# D: confirmation, raw

## passport (20 repos with all three arms; 20 scored)

| Arm              |  Mean | Under 0.70 | Key field | $/repo | Pass |
| ---------------- | ----: | ---------: | --------: | -----: | ---- |
| tier1            | 0.781 |       6/20 |      0.85 | 0.0136 | no   |
| tier2            | 0.855 |       4/20 |      0.90 | 0.1009 | no   |
| tier1@low (pick) | 0.741 |       9/20 |      0.75 | 0.0090 | no   |

Primary: the pick does not pass. Field means: kind 0.75, devices 0.65, os 0.70, ships 0.75, languages 0.86.
Secondary, against tier2 (20 paired repos): mean difference -0.114, one-sided 90% lower bound -0.169 (margin -0.05); under 0.70 9 vs 4 (allowed 5). Non-inferiority fails.

## ui (20 repos with all three arms; 14 scored)

| Arm              |  Mean | Under 0.70 | Key field | $/repo | Pass |
| ---------------- | ----: | ---------: | --------: | -----: | ---- |
| tier1            | 0.700 |       6/14 |      0.57 | 0.0093 | no   |
| tier2            | 0.786 |       4/14 |      0.64 | 0.0547 | no   |
| tier1@low (pick) | 0.671 |       7/14 |      0.64 | 0.0070 | no   |

Primary: the pick does not pass. Field means: ui 0.93, stack 0.64, styling 0.57, themes 0.50, tokens 0.75.
Secondary, against tier2 (14 paired repos): mean difference -0.114, one-sided 90% lower bound -0.193 (margin -0.05); under 0.70 7 vs 4 (allowed 5). Non-inferiority fails.

## arch

| Arm          |         Gate | Gate 2% | Entry | Outside | Gone | $ total | Pass |
| ------------ | -----------: | ------: | ----: | ------: | ---: | ------: | ---- |
| tier1 (pick) |         0.75 |    0.80 |  0.70 |    0.67 |   16 |    1.84 | no   |
| tier2        |         0.80 |    0.85 |  0.76 |    0.64 |    2 |    4.73 | no   |
| tier3        | not run on D |         |       |         |      |         |      |
