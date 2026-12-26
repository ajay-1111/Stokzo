# Personal data

This explains how the app helps with UK GDPR and the Data (Use and Access) Act 2025. It is not legal advice.

## Who is responsible

The shop decides why data is used, so it is the **controller**. Whoever runs the server for the shop is its **processor**, and the two need a written agreement (UK GDPR Article 28). The hosting, email and card companies are sub-processors and belong in that agreement.

## What is held

The list in the app (**Privacy**) and in the [design document](lld.html) comes from one place in the code, `src/modules/privacy.js`, so the two always match. In short: staff details, hours, pay, training and right to work dates; who made each sale; sign-ins; and refused sales or incidents. Customers are not identified unless they choose to join the loyalty scheme, ask for a receipt by email, or somebody writes about them in an incident. Dates of birth and card numbers are never stored.

## Customers

- **Loyalty** is by agreement. The till shows staff the words to say, and nobody joins without a yes. It holds a name, a phone number or email, points and purchases. Details are encrypted, staff see only a first name, and nothing is used for adverts.
- **A copy, or removal:** **Customers > More**. Removing deletes their details at once. The sales stay without a name, because tax records must be whole.
- **Forgotten by themselves** after 24 months without a visit.
- **An address for one receipt** is used for that receipt, and deleted 7 days after it is sent.
- **Tabs** hold a name and, if given, a number, encrypted. They are deleted 30 days after the tab is paid and closed.
- **Orders placed ahead** hold a name, number and order, encrypted. The name and number are deleted 30 days after the order is finished. The order page has no cookies, adverts or trackers.
- **Invoice photos** are read on the server itself, never sent to another company, and not kept.
- **"Do you sell…?"** counts products, never people.
- **Asking for help** keeps a name, an email address, the shop, what was written and any pictures, all encrypted. They are deleted 24 months after the ticket is closed.
- **When support looks inside a shop,** it is written in the shop's own records with the reason. Support never sees customers' details, pay, passwords, PINs or card keys.
- **Gift cards** are not tied to a person.
- **The customer screen** shows a first name at most. A phone number or email typed on it is encrypted, used once and removed.
- **Digital proof of age** keeps only "old enough", for a day.
- **Talking to Stokzo** keeps nothing. Stokzo gets words, never sound. A browser that cannot listen by itself may send the sound to its maker, and the screen says so.
- **Cameras** stay in the shop's own recorder. Stokzo writes down who opened one, when and why.
- **Alerts** go through the phone maker's service, sealed so that it cannot read them.

## What the app does

| Right or duty | In the app |
| --- | --- |
| To be told | A privacy notice for everybody, before and after signing in |
| Copy of data | One press under **My work**, or the owner can make it |
| Correction | The owner edits the person, or the person asks |
| Erasure | **Team > Remove details**, once they have left and been paid |
| Objection and complaints | A form for staff, and a register for the owner, with a 30-day clock |
| Breach | **Privacy > Record a data breach** counts down 72 hours |
| Keeping no longer than needed | Deleted every day by itself, after the periods in `config/default.json` |
| Security | Encryption, separation, permissions, logs and tests |
| Least data | Holidays never ask why. Payslip emails never show amounts |

## What a person still has to do

- Pay the ICO data protection fee, if it applies, and name a contact under **Privacy**.
- Sign agreements with the companies that host the app, send email and take cards.
- Tell customers about the loyalty scheme in the shop's own privacy notice.
- Keep the right to work document itself somewhere safe. Stokzo holds only what was seen and when.
- Add Twilio, Xero, QuickBooks and any delivery app you use to your list of processors.
- Tell staff about any cameras, and add that to the notice.
- Check who is asking before handing over data.
- Decide whether a breach must be reported to the ICO and to the people affected.
- Finish the [risk assessment](legal/dpia.md) and practise the [breach plan](legal/breach-plan.md).
- Have a lawyer check the notice, the retention periods and everything in the `legal` folder.

## Other countries

Many laws share these ideas, but not the details. Before using it outside the UK, set `privacy`, `retention`, `tax`, `age` and `pay` in the configuration for that country, translate the notice, check where data may be stored, and take local advice.
