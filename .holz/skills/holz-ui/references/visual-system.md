# Visual hierarchy, typography, spacing and tokens

Follow a rendered component back to its shared implementation and identify the smallest change that preserves its other callers.

Start with a populated screen.
Rank its heading, deciding evidence and action in reading order.
Adjust type size, weight, proximity and alignment until the related values read together.
Compare two density treatments using the same long title, missing value and large number. [Principles of visual design](https://www.nngroup.com/articles/principles-visual-design/)

Use an existing semantic token for a role such as selected background.
Trace the token through each theme to its rendered value.
Add a component variant only if its trigger and intended callers can be named.
Check idle, focused, selected and unavailable controls beside one another and measure text contrast on the actual background.

In a shared editor toolbar, verify the new label fits at the longest supported translation and that the neighboring editor still uses its approved spacing.
Capture both callers and document the source of any intentional exception.
