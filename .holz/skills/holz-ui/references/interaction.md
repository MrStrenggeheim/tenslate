# Forms, copy, states and recovery

Map each action to what the user sees while waiting, after success and when the outcome is uncertain.

For a form, label each field with the answer it requests and put a format example where someone types.
Name the submit action for its consequence.
On failure, retain valid entries, identify the field and give a correction someone can make. [W3C form notifications](https://www.w3.org/WAI/tutorials/forms/notifications/)

Exercise an empty account and a filtered list with zero results separately.
Offer the next meaningful step for each, such as creating the first item or clearing the filter.
For deletion, show what will disappear and where recovery is available.

Delay a save, submit twice, then disconnect after the request leaves.
Check the stored result before offering a retry when duplicate submission has a cost.
Keep the draft and distinguish pending, confirmed and unknown outcomes in visible text.
Verify that assistive technology receives the completion message once.
