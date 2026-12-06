# Over-Loop: walkthrough as a first-time visitor (5 Dec 2026)

This is a simulated walkthrough of the deployed site, not a study with real participants. The walkthrough used the public pages without an account or sample intake data. The UX redesign in the working tree is not included in these observations until it is deployed.

## Tasks and observed results

| Visitor task | What happened on the live site | Result |
| --- | --- | --- |
| Find how to prepare a swollen battery | `/guide` lists batteries; `/guide/battery` warns about fire risk, isolating damaged batteries and not mixing them with ordinary rubbish. | Guidance is reachable without sign-in. |
| Find a collection point for that battery | The guide links to `/drop-points?category=battery`; the page says there are currently no confirmed open points. | Honest status, but the visitor cannot finish the disposal journey. |
| Track an item without a receipt code | `/tracking` explains where the code comes from and links to “ของฉัน” and help. An empty or malformed code produces a clear error. | Recoverable, but only a person who has actually handed over an item can complete this task. |
| Ask a disposal question | `/chat` offers example questions and warns that answers may be wrong. The live page still says questions go to Google Gemini. | The disclosure reflects the current live service; update it when provider selection becomes reliable. |
| Start from a 390 px wide phone screen | The homepage shows “เริ่ม: เลือกของที่มี”, a collection-point link and a tracking link above the fold. The bottom navigation exposes Home, Start, Points, Tracking and Login. | The three public tasks are visible without opening a menu. The collection link says “ดูจุดรับใกล้ฉัน” even though there are no points yet; “ตรวจจุดรับ” would set a clearer expectation. |

## Priorities from the walkthrough

1. **Finish the public journey with real collection data.** Until a real point is verified, keep the empty state and do not imply that a person can deliver an item through Over-Loop. Add a confirmed point only with its address, hours, accepted categories and contact details.
2. **Keep status and recovery states distinct.** An empty catalogue, an unavailable API, and an unknown category require different messages. The list and detail guide pages now distinguish these states; test the unavailable API branch in a controlled environment.
3. **Disclose the actual AI route.** The chat and photo analysis screens should tell visitors which provider processes their input, including backup use, and should avoid naming Pathumma as active until the key and live request are verified.
4. **Make the three public tasks visible at every narrow screen size.** A first-time visitor should be able to start the guide, check a collection point and track a receipt from the main navigation without looking through staff or partner features.
5. **Test with people outside the team.** Ask at least five people with mixed device literacy to complete the battery preparation, point lookup and receipt tracking tasks. Record whether they finish without prompting, where they hesitate and the words they misunderstand. Do not treat this simulated walkthrough as that evidence.

## Checks still needed

- Repeat these tasks on a small phone viewport and with keyboard navigation after the UX redesign is deployed. The current live homepage was inspected at 390 × 844 px; the pending redesign has not been tested.
- Verify the no-API error states, which cannot be observed on a healthy production service.
- Compare Pathumma with staff-labelled device photos before judging assessment quality. No Pathumma API key or labelled real-photo dataset is available yet.
