# Putting Print Pixel on cPanel hosting

Shared hosting cannot build or install anything, so the shop is built on your
computer and uploaded ready to run. `npm run package:cpanel -- https://printpixel.us`
makes two files in `deploy/cpanel/`:

| File | What it is |
|---|---|
| `printpixel-site.zip` | The shop, with every uploaded image and customer artwork |
| `database.sql` | All the data: products, prices, pages, settings, orders, the admin account |

The address you give the command is built into the pages, so it has to be the
real one, spelled the way visitors will see it: `https://printpixel.us`, without `www`.

## What the hosting must have

- **Setup Node.js App** in cPanel (under *Software*). Without it the plan cannot
  run this shop; ask the host to switch it on.
- **Node.js 22** in that tool's version list (20.19 or later, or 24, also work).
- A MySQL or MariaDB database.
- **SSL (https) on the domain.** Nobody can sign in over plain http.

## First install

1. **Create the database.** cPanel → *MySQL Databases*: make a database, make a
   user, and add the user to the database with *All Privileges*. Give the user
   a long password of letters and numbers only. Note the database name, the
   user name and the password; cPanel puts your account name in front of the
   first two (`account_printpixel`).
2. **Import the data.** cPanel → *phpMyAdmin* → click the new database →
   *Import* → choose `database.sql` → *Import*.
3. **Upload the shop.** cPanel → *File Manager*. In your home folder (not inside
   `public_html`) make a folder named `printpixel`, open it, upload
   `printpixel-site.zip`, then right-click the zip → *Extract*.
4. **Enter the database details.** In File Manager → *Settings*, tick *Show
   Hidden Files*. Open `printpixel/site/.env` with *Edit* and replace the three
   `CHANGE_ME` values with the ones from step 1. Save.
5. **Create the app.** cPanel → *Setup Node.js App* → *Create Application*:

   | Field | Value |
   |---|---|
   | Node.js version | 22 |
   | Application mode | Production |
   | Application root | `printpixel` |
   | Application URL | `printpixel.us` |
   | Application startup file | `server.js` |

   Click *Create*. Do **not** click *Run NPM Install*: nothing needs installing.
6. **Open the site.** Then sign in at `/admin` with the same email and password
   you use on your computer, and change the password under *Admins* (open your own account).

## Later releases

Run `npm run package:cpanel -- https://printpixel.us --update`, upload
`printpixel-update.zip` into the same `printpixel` folder, extract it over what
is there, and click *Restart* in *Setup Node.js App*.

The update holds code only. Do not upload `printpixel-site.zip` again and do
not import `database.sql` again: the first resets `.env`, and the second
replaces every table, which deletes the orders taken since.

## Back up

Two things hold everything the shop cannot recreate: the database (phpMyAdmin →
*Export*) and the folder `printpixel/site/storage` (images and customer artwork).

## If it does not come up

- **An error page instead of the shop.** In *Setup Node.js App* the app must
  show as started, with startup file `server.js` and Node.js 22. Restart it
  after any change to `.env`.
- **The shop opens but pages fail.** The database details in
  `printpixel/site/.env` are wrong, or `database.sql` was imported into a
  different database. If both are right, change `DATABASE_HOST` from
  `localhost` to `127.0.0.1`.
- **Images are slow the first time.** Each size of each image is made once on
  first view and then kept.
