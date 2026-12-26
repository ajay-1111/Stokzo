# Security

## Report a problem

Please do not open a public issue. Use **Security > Report a vulnerability** on this repository, which only the owner can see. Say what you did and what happened. Never test on a shop you do not own.

## How it is protected

The [design document](docs/lld.html) lists each attack with its first and second defence. In short:

- **Shops are separated by the database.** The app signs in with a role that can only see one shop at a time and cannot change or delete records.
- **Passwords and PINs** are mixed with a key and hashed with scrypt (N=2^17 for passwords). Attempts are counted before they are checked.
- **Personal details and secrets** are encrypted with AES-256-GCM. The key is never in the database.
- **The support desk is apart from the shops,** with two-step sign-in for everybody. Looking inside a shop needs a reason, ends by itself, and is written where the shop can see it.
- **A customer's tablet can only show the basket.** It joins with a number that works once, keeps its key in a cookie that scripts cannot read, and nothing it sends can change a sale.
- **Card and bank details for monthly plans** are typed on Stripe's page. Its messages are checked for a signature and their age, and then the truth is asked for again.
- **Talk to Stokzo** only suggests. Each action goes through the same permission checks after a yes.
- **Records are sealed in a chain**, and the newest seal goes to the owner by email.
- **The browser** gets a strict content policy, cookies that scripts cannot read, and no code from anywhere else.
- **Addresses typed in by a shop** cannot point inside our network.
- **One required package.** Every push is tested, audited and scanned.

No software can promise that it is impossible to break into. Before many businesses rely on this, pay for an independent penetration test.

## Never commit

`.env`, `config/local.json`, keys, passwords, backups or logs. `.gitignore` covers them. If a key is ever committed, treat it as stolen and change it (`npm run rotate`), because removing the commit does not remove copies.
