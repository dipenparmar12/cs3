# Provider search: a mix, a steady queue, a fallback that remembers

**Status:** agreed 2026-12-22 (owner's PRD "Intelligent Provider Search and Adaptive Streaming Source Discovery"). What is built is in [ROADMAP](./ROADMAP.md) §2.

Replaces §4.4 and §4.5 of the [viewer plan](./2026-12-22-viewer-experience-plan.md) and §3.3 of the [title on screen plan](./2026-12-22-title-on-screen-first-plan.md). Order, ranking, cache and queue stay the ones the app has; nothing is built beside them.

## 1. Order of work

| # | Step | What the viewer notices | PRD |
|---|---|---|---|
| 1 | A page is read once (§3.1) | Less waiting before a series starts; fewer requests to a site | §7 |
| 2 | A mix decides who is asked first (§3.2) | Reliable sources early, and new ones get a turn | §3, §5 |
| 3 | A steady queue (§3.3) | One slow site no longer holds up the others | §3, §8 |
| 4 | Fallback: 3 that had the title, 3 at random (§3.4) | An empty page fills itself, before Play too | §6 |
| 5 | Found once, used everywhere (§3.5) | Opening the same title from another source shows links at once, episodes too | §7 |
| 6 | Settings (§4) | One choice, the rest behind it | §10 |
| 7 | Ranking by what plays (§3.6) | A site with many wrong or dead links sinks | §4, §9 |

## 2. Today (read in code)

| PRD asks for | The app has | Missing |
|---|---|---|
| Mixed selection | Random order (default), or by score with every tenth place for a new provider (`cs3/searchOrder.ts`) | The two together, language and kind, recent success |
| No waiting for a batch | Groups of 10 to 40; the next starts when the slowest of the last has answered (`walkDiscovery`) | A steady queue. Measured 2026-12-22: 40 s still on two slow sites with 93 waiting |
| No early stop on one hit | A search ends after about 10 providers when one has the exact title | A number that is always asked |
| Fallback to matched providers | Only on Play, in groups of 10; an opened page asks nobody else | 3 + 3, and on the page |
| Shared, lasting cache | Per title and per provider, kept 30 days, merged, never emptied by a failed refresh; same requests shared | Episodes; "had nothing" on the other providers' own pages |
| Ranking by playback | Plays 1.5, links 1.2, right content 1.0, results 0.6; cancelled calls and the viewer's own network never count | "Has the title asked for"; older results count like new ones |
| Foreground first | Built 2026-12-22 (`CallScope`) | — |

## 3. Steps

### 3.1 A page is read once

A series' episode list, and a film's link address, were read from the site and thrown away; the next step read the same page again. They now go through the page cache.

### 3.2 The mix

One pure function in `cs3/searchOrder.ts` deals the whole list in an order where any stretch of it has the same shares:

| Kind | Of 15 | Who |
|---|---|---|
| Reliable | 4 | Rated good or strong, on at least 8 observations |
| Random | 4 | Anybody |
| Fits | 3 | Declares one of the viewer's languages, or the kind of title when it is known |
| Worked lately | 2 | Gave links or played in the last 7 days |
| New | 2 | Fewer than 5 observations |

- Every kind is shuffled first, so the four reliable ones are not always the same four.
- Nobody is dealt twice. When a kind runs out, its places go to the random one. Everybody is in the order, so nobody is out of reach.
- Pinned and liked providers still lead; disliked and blocked ones trail; excluded ones are not in the list at all.
- Both searches use it: the search screen, and looking for a title's sources.

### 3.3 A steady queue

- A place that comes free takes the next provider at once.
- A search asks 30 providers, all 30. If none has the title it goes on, up to 90 providers or 45 s. A saved number is kept.
- Looking for sources stops taking new providers when a good source is there, unless "Keep looking after the first good source" is on. What was asked may still answer.
- 15 at once is the PRD's number, 8 is today's. Measured before it becomes the default (§5).

### 3.4 Fallback

```text
Results for "The Odyssey":  A  B  C  D  E            You open A.

A has sources                  ->  shown; nobody else is asked before Play
A has none, fails, or is still silent after 8 s:
  first     B  C  D  + 3 from the mix
  then      E        + the mix, one by one as places come free
  stop      a good source, 18 providers or 45 s; then "Try more providers"
```

- "Has the title" is today's strict test (`cs3/searchSiblings.ts`): the same IMDb id, or the same name with years at most one apart. B, C and D are asked for links directly, not searched again.
- The 18 and the 45 s are the open page’s. Play joins the same search and goes on as "Keep looking" says, so nobody ends at 18 with nothing.
- A title opened from Home has no A: it starts at the first group.
- The page never starts playing by itself. Play joins what is running.
- Sources the viewer chose for the search stay the only ones asked.

### 3.5 Found once, used everywhere

- What B gave while A was open is on B's page at once, for a film and for an episode. So is "B had nothing", for as long as that counts today.
- "Check again" asks again. An expired link is renewed by its own provider.

### 3.6 Ranking

- A search counts as useful when a row is the title asked for, not for any row.
- A result counts half after 30 days (faded once, when the app starts).

## 4. Screen

Settings → Sources → Finding videos:

```
 How to search                                                   (i)
 (•) Balanced          Reliable sources, random ones and new ones, mixed
 ( ) Reliable first    Those that played best for you
 ( ) Random            A new order every time
 ( ) Everything        Asks every source you have on. Slower

 Sources asked per search                                  [ 30   v ]
 Asked at the same time                                    [ 15   v ]

 Try other sources when one has nothing                      [ on  ]
 Keep looking after the first good source                    [ on  ]
 Use links found before                                      [ on  ]
 Get ready to play in advance                                [ on  ]

 > The mix                                      4 · 4 · 3 · 2 · 2
```

The mix, opened in place:

```
 v The mix                                      4 · 4 · 3 · 2 · 2
     Reliable       ########············   27%   [-] 4 [+]
     Random         ########············   27%   [-] 4 [+]
     Fits you       ######··············   20%   [-] 3 [+]
     Worked lately  ####················   13%   [-] 2 [+]
     New to you     ####················   13%   [-] 2 [+]
                                             [ Restore defaults ]
```

- "Your order", for who chose it before, stays as a fifth choice.
- "Put the best sources first" goes: it is "Reliable first".
- The PRD's "Randomize within priority groups" is not a switch. Without it the same four reliable ones are asked every time, which is what the mix is there to end.

## 5. Done when

- Over 1,000 searches with 200 providers: the shares hold in the first 15, every neutral provider comes up, no excluded one does, two searches in a row do not ask the same 15.
- One provider that never answers delays no other.
- Five results, A empty: B, C, D and three more are asked, each once, and B, C, D are not searched.
- Back, open B: nobody is asked and its sources are there. The same for an episode.
- 8, 15 and 24 at once are compared on one large installation: first result, all 30, processor and memory. The default follows from that.
- A list of 1,500 providers is ordered in under 20 ms.
