# How each app prices a home's rent

Two of our apps suggest a rent from Westrom's own leases, by two different rules. The same home can get two prices.
Read from the code of both on 2026-12-23.

- **Staff app** (`Westrom_Security_Deposit`, `backend/services/owner_leads.py`): the estimate on an owner lead.
- **This app** (`api/src/estimator/estimate.ts`): the website's estimator, the market range on an owner's page, and the
  two prices suggested on a lead page (`prices()` in `api/src/portal/leads.ts`). A person confirms those two.

## The differences

| | Staff app | This app |
|---|---|---|
| Which homes | Within 3 miles, when both homes are on the map. The same ZIP when one is not | The same ZIP. Too few: the ZIPs that share its first 3 digits |
| Bedrooms | The same number | The same number, until there are too few homes |
| Baths | Within half a bath, when both are known | Not looked at |
| Size | Within 25%, when both are known | Within 15%, then 25%, then any size |
| Lease | Started in the last 12 months (372 days) | Any active lease, however old |
| How many | At least 3, the 8 nearest at most | 5 if it can, but it answers from 1 |
| Too few | No price: "set the price by hand" | Looks wider, and nearly always answers |
| A home of another size | Its rent is scaled to this home's size | Its rent is used as it is |
| The price | One: the middle one. The lowest and highest rent beside it | Two: a quarter of the way up the rents, and three quarters |
| Rounding | To $25 | To $25, and the two at least $50 and 5% apart. A lead page then goes to $10 |
| The rent of a home | What the tenant is charged now, from Rentvine's running charges | The website index, and the homes nearby on owner and lead pages: the rent on the lease, else the unit's. An owner's own homes: what the tenant is charged now |
| Our own test homes | Left out | Not left out |

## One example, invented

The home: 3 bedrooms, 2 baths, 1,500 sq ft, ZIP 76137. The day: December 23, 2026.

| Home | ZIP | Miles | Beds, baths | Sq ft | Rent | Lease began | Staff app | This app |
|---|---|---|---|---|---|---|---|---|
| A | 76137 | 1.0 | 3, 2 | 1,500 | $2,000 | Nov 2026 | $2,000 | $2,000 |
| B | 76137 | 2.0 | 3, 2 | 1,400 | $1,950 | Jun 2026 | $2,089 | $1,950 |
| C | 76131 | 1.5 | 3, 2 | 1,600 | $2,200 | Mar 2026 | $2,063 | no: another ZIP |
| D | 76137 | 2.5 | 3, 2.5 | 1,800 | $2,350 | Sep 2026 | $1,958 | $2,350 |
| E | 76137 | 5.0 | 3, 2 | 1,500 | $1,700 | Oct 2026 | no: too far | $1,700 |
| F | 76137 | 0.5 | 3, 2 | 1,520 | $1,795 | Jul 2023 | no: too old | $1,795 |
| G | 76137 | 0.8 | 4, 2 | 1,550 | $2,500 | Aug 2026 | no: 4 bedrooms | no: 4 bedrooms |

- **Staff app: $2,025** (rents from $1,950 to $2,350). The middle of $1,958, $2,000, $2,063 and $2,089 is $2,031.
- **This app: $1,800 to $2,000.** Only four homes are within 15% in size, so it takes 25%, which adds D. In order the rents
  are $1,700, $1,795, $1,950, $2,000 and $2,350. The second is $1,795 and the fourth is $2,000.

`api/src/estimator/estimator.test.ts` checks this app's side of the example.

## Why lead pages do not follow the staff app's rule yet

Two things it needs are not in what this app reads:

1. **Where each home is.** The staff app asks MapTiler for a point on the map for each address and keeps it. We hold no
   points, for our homes or for the lead's.
2. **The rent charged now, for every home.** The staff app reads each lease's running rent charge. We read it for the homes
   of the owner whose page is read, not for all homes. The unit's rent stays at the rate it was last listed at: a renewal
   never changes it.

Going by ZIP alone would not be the same rule. On the example it takes A, B, D and E and gives $1,975, not $2,025: a third
price, that looks like the staff app's and is not. So the suggestion on lead pages is as it was.

What it would take, best first:

1. **The staff app answers.** It gives its price for an address, bedrooms, baths and size to this app, with a key. One
   calculation, so the two can never differ. It needs a small read-only address there.
2. **We work it out here.** We need a MapTiler key, a table of points, our homes' addresses sent to MapTiler once, each
   lead's address sent when a page is made, and one more read of Rentvine for the running charges.

Someone also has to say how one price becomes the two on a lead page ("Rent it fast" and "Wait for more").

## If the website and the owner's market range were switched too

The owner's decision; nothing was changed. Both would show one price, or the lowest and highest rent nearby, which is
wider than today's range. Some visitors and owners would see no price, where fewer than 3 homes nearby were leased in a year.
Homes of another size would be scaled. Old leases would stop pulling the price down.
