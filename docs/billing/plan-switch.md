# Monthly to yearly

Needt does not call Creem's upgrade endpoint. A monthly Pro subscriber is sent to the Creem customer portal, where the change is confirmed. Creem docs checked 24.12.2026.

## Why the portal

- `subscriptions.upgrade` exists and takes effect immediately, charging the prorated difference at once (https://docs.creem.io/features/subscriptions/managing#update-behavior-options).
- The docs we read give no way to preview that charge, and do not say what the next renewal date is after a month to year change, or what a declined card does. Needt cannot show those before a confirm button of its own.

## What the Creem setting really opens

The portal offers a change of plan only between products in one product group (Creem also calls it a bundle) with self-service switching on. Without a group there is no change of billing cycle (https://docs.creem.io/features/customer-portal).

- **It works both ways.** The one setting lets customers "upgrade or downgrade" (https://docs.creem.io/features/product-bundles). So yearly to monthly opens too. We found no setting for one direction only; the group has `upgrades_enabled`, `upgrade_behavior` and `upsells_enabled` (https://docs.creem.io/api-reference/endpoint/update-product-group).
- **A downgrade can refund money.** With `proration-charge-immediately`, "unused time and tax are refunded to the original payment method" on a downgrade (https://docs.creem.io/features/subscriptions/managing#update-behavior-options). That is written for the upgrade endpoint; whether the portal does the same is not confirmed.
- **It is not limited by Needt.** Every Pro subscriber who opens the portal can switch, from "Invoices and payment" or a link in Creem's emails, whatever `billing_plan_switch` says. That includes people Needt hides its button from: discounted plans and Creem trials.
- **Upsells stay off** (`upsells_enabled: false`). They offer the group's products at checkout, where Needt has already picked the product.

## Who gets the button in Needt

Monthly Pro billed by Creem. Not: a discounted subscription or anyone the student price applies to (the button quotes list prices), or a Creem free trial (a `subscription.trialing` event with no `subscription.paid` after it).

## Before turning on `billing_plan_switch`

Do all of this in test mode first. Test and live have separate products (https://docs.creem.io/getting-started/test-mode), so the live group is created only after the checks pass.

1. Create a product group with exactly Pro monthly and Pro yearly (never Lifetime): self-service switching on, upsells off, billing `proration-charge-immediately`. If the dashboard does not show the billing choice, set `upgrade_behavior` through the API.
2. Buy monthly, switch in the portal and check:
   - the page shows the charge and the next renewal date before the confirm button;
   - the next renewal is one year from the switch, and only the unused part of the month is credited;
   - a declined card (`4507 9900 0000 0028`) leaves the monthly plan as it was;
   - the webhooks arrive and Needt shows "yearly".
3. Switch the same account back to monthly: note what is refunded, and check Needt shows "monthly". Decide whether that is acceptable.
4. With a student discount: see whether the portal allows the switch and what yearly then costs. Creem says its upgrade endpoint "can reject subscriptions that have a discount applied".
5. If Pro monthly has a Creem trial: check the Needt button stays hidden during it and appears after the first charge, and see what the portal offers during the trial. A paid trial was not considered.
6. Turn on `billing_plan_switch` (it also needs `billing_checkout`).

If any check fails, leave the flag off.

## Not confirmed

Creem's docs do not say: what the portal shows before a plan change is confirmed, how the portal bills a downgrade, what a switch does during a trial or to a discount, or which events a free trial sends besides `subscription.trialing` at the start.

## Not covered

`Subscription.amount` comes from the checkout order, so it keeps the monthly value after a switch.
