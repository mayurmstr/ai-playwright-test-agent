# Writing tests

Tests are lists of plain-English steps. Most steps match a built-in phrase and
run without any model call; anything else is resolved by Claude at run time.
Run `qa-agent plan <path>` to see which steps fall into which group before
running anything.

## File formats

### JSON suite (recommended)

```json
{
  "suite": "Shopping",
  "baseUrl": "{{BASE_URL}}",
  "tags": ["web"],
  "variables": {
    "BASE_URL": "https://www.saucedemo.com",
    "USERNAME": "standard_user",
    "PASSWORD": "{{APP_PASSWORD}}"
  },
  "beforeEach": [
    "Navigate to {{BASE_URL}}",
    "Fill \"{{USERNAME}}\" into the \"Username\" field",
    "Fill \"{{PASSWORD}}\" into the \"Password\" field",
    "Click the \"Login\" button"
  ],
  "tests": [
    { "name": "Catalogue loads", "tags": ["smoke"], "steps": ["Verify there are 6 \"[data-test=inventory-item]\" items"] },
    { "name": "Not ready yet", "skip": true, "steps": ["..."] }
  ]
}
```

| Field | Meaning |
|---|---|
| `suite` | Suite name (defaults to the file name) |
| `baseUrl` | Used to resolve relative `Navigate to /path` steps |
| `tags` | Added to every test in the suite |
| `variables` | Suite variables; values may reference environment variables |
| `beforeEach` | Steps run before every test, shown as "setup" in reports |
| `tests[].name` / `steps` | Required |
| `tests[].tags` / `skip` | Optional |

### Plain-text test

One test per `.txt` or `.test` file, one step per line:

```text
Test: Conditional steps and keyboard input
Tags: regression, conditional
# Lines starting with # are comments
Navigate to "https://www.saucedemo.com"
If "Accept cookies" is visible, click "Accept cookies"
Press "Enter" in the "Password" field
```

## Targets

Put the thing you are acting on in quotes. A target can be:

- **Visible text or an accessible name:** `"Login"`, `"Add to cart"`
- **A label or placeholder:** `"Email address"`, `"First Name"`
- **A test id:** `"shopping-cart-link"` matches `data-test`, `data-testid` or `data-qa`
- **A CSS or XPath selector:** `"[data-test=inventory-item]"`, `".row"`, `"//nav//a[2]"`
- **A loose description:** `"sort"` fuzzy-matches `<select data-test="product-sort-container">`

A kind word after the target narrows the search: `button`, `link`, `tab`,
`field`, `input`, `box`, `checkbox`, `dropdown`, `heading`.

## Step reference

Numbering (`1.`, `2)`) and bullets (`-`) at the start of a step are ignored.
Phrases are case-insensitive; `'single'` and `"double"` quotes both work.

### Navigation

| Step | Action |
|---|---|
| `Navigate to https://site.test` / `Go to "/cart"` / `Open {{BASE_URL}}` | navigate |
| `Go back` · `Reload the page` | back · reload |

### Interaction

| Step | Action |
|---|---|
| `Click the "Login" button` · `Click on "Add to cart"` · `Press the "Checkout" button` | click |
| `Double-click "Row 1"` | dblclick |
| `Hover over the "Menu" icon` | hover |
| `Fill "bob" into the "Username" field` · `Type "x" in "Search"` | fill |
| `Set the "Password" field to "secret"` · `Clear the "Search" box` | fill |
| `Select "Pro" from the "Plan" dropdown` | select (by label, then value) |
| `Check "Remember me"` · `Uncheck the "Newsletter" checkbox` | check / uncheck |
| `Press "Enter"` · `Press Tab` · `Press "Control+A" in the "Notes" field` | press |
| `Upload "fixtures/cv.pdf" to the "Resume" field` | upload (path relative to the suite file) |

### Waiting

| Step | Action |
|---|---|
| `Wait 2 seconds` · `Wait 500ms` | fixed wait (avoid when possible) |
| `Wait for "Results" to be visible` · `Wait for "Spinner" to disappear` | wait_for |

Every element step already waits for its target (up to `--timeout`), so explicit
waits are rarely needed.

### Assertions

Start with `Verify`, `Assert`, `Expect`, `Ensure`, `Confirm`, `Validate` or
`Check that`.

| Step | Checks |
|---|---|
| `Verify "Products" is visible` · `Verify the page shows "Welcome"` | visible |
| `Verify "Error" is not visible` | hidden or absent |
| `Verify the "badge" text is "2"` | exact text |
| `Verify the "error" message contains "locked out"` | text contains |
| `Verify the "Email" field has value "a@b.c"` | input value |
| `Verify the "Save" button is disabled` · `Check that "Terms" is checked` | enabled / disabled / checked / unchecked |
| `Verify there are 6 ".item" items` | element count |
| `Verify the URL contains "inventory"` · `Verify the URL is "https://..."` | URL |
| `Verify the page title is "Swag Labs"` | title |

### Data and control flow

| Step | Action |
|---|---|
| `Store the text of "Item total" as TOTAL` | saves text (or input value) into `{{TOTAL}}` |
| `If "Accept cookies" is visible, click "Accept cookies"` | runs the inner step only if the condition holds |
| `If "Banner" is not visible: take a screenshot` | negative condition |
| `Take a screenshot named "checkout"` | screenshot added to the report |

### Free-form steps (Claude)

Anything else goes to Claude together with a snapshot of the page:

```text
Open the product page of the most expensive item
Make sure the cart icon now shows one item
Dismiss whatever promotional popup is showing
```

Claude returns one action and the ref of the element from the snapshot; the
engine turns it into a stable locator and caches it, so the next run makes no
model call for that step.

## Variables

`{{NAME}}` is replaced at run time. Lookup order:

1. values captured with `Store the text of ... as NAME` during the test
2. the suite's `variables`
3. environment variables (including `.env`)

Values of variables whose names contain `pass`, `secret`, `token` or `key` are
masked in console output and reports.

## Tips

- Prefer test ids or labels in quotes. They give the most stable locators.
- Write one action per step. A step like "log in and open the cart" works with
  Claude, but it becomes a single action and is harder to diagnose.
- Tag tests (`smoke`, `regression`) and run subsets with `--tag` / `--exclude-tag`.
