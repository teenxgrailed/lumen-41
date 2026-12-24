# Monthly to yearly

Needt does not call Creem's upgrade endpoint. A monthly Pro subscriber is sent to the Creem customer portal, where the change is confirmed. Checked 24.12.2026.

## Why the portal

- `subscriptions.upgrade` exists and takes effect immediately, charging the prorated difference at once (https://docs.creem.io/features/subscriptions/managing#update-behavior-options).
- The docs we read give no way to preview that charge, and do not say what the next renewal date is after a month to year change, or what a declined card does. Needt cannot show those before a confirm button of its own.

## Before turning on `billing_plan_switch`

1. In Creem, create a product group with exactly Pro monthly and Pro yearly, self-service switching on, billing `proration-charge-immediately` (https://docs.creem.io/features/product-bundles). Without a group the portal offers no change of billing cycle (https://docs.creem.io/features/customer-portal).
2. In test mode, buy monthly, switch in the portal and check:
   - the page shows the charge and the next renewal date before the confirm button;
   - the next renewal is one year from the switch, and only the unused part of the month is credited;
   - a declined card (`4507 9900 0000 0028`) leaves the monthly plan as it was;
   - a student discount is still applied to yearly;
   - the webhooks arrive and Needt shows "yearly".
3. Turn on `billing_plan_switch` (it also needs `billing_checkout`).

If any check fails, leave the flag off.

## Not covered

`Subscription.amount` comes from the checkout order, so it keeps the monthly value after a switch.
