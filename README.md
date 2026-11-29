# find-my-job

A small job search helper that runs on your own computer.

**Download page (中文｜English):** https://jchodev.github.io/find-my-job/

## Download for Windows and Mac

Get `find-my-job.zip` and `find-my-job-guide.pdf` from the [latest release](https://github.com/jchodev/find-my-job/releases/latest). The same zip works on both.

| | Needs | Open with |
|---|---|---|
| **Windows** 10 or 11, 64-bit | Nothing to install | **start.bat** |
| **Mac**, macOS 13.5 or newer | **Node.js 24 or newer** (the LTS version) from https://nodejs.org | **start.command** |

## Start

1. Unzip the download. `find-my-job-guide.pdf` has every step.
2. Mac only, once: install Node.js.
3. Double-click **start.bat** (Windows) or **start.command** (Mac). The first time, a Mac blocks it: open **System Settings** → **Privacy & Security** → **Open Anyway**.
4. Your browser opens the app. Keep the app's window (the black window, or Terminal) open while you use it.
5. Follow the steps on the first page to get a free NVIDIA API key.

**Running from the source code instead of the download:** install Node.js, then start the same way. The first start needs the internet to set up PDF reading.

## Use

| Page | What it does |
|---|---|
| **CV** | Remove your personal details first. Upload Word or PDF, create `cv.md`, check it, save it. The next two pages stay locked until you save it. |
| **Find Job** | Your tracker and your job titles (add or remove them, up to 20). Each title has buttons that open LinkedIn and Indeed searches. |
| **Add Job** | Add a job and paste its job description. |
| **Prepare Interview** | Choose a job in Interested, Applied or Interview and open its interview preparation. |
| Job page | Four tabs: **Score** (1 to 5 with reasons), **CV & cover letter** (Word or PDF), **Application questions**, **Interview prepare**. |
| **Update** | Gets the latest scoring and writing rules from [career-ops](https://github.com/career-ops-hq/career-ops), explains the changes in English and Chinese, and asks before using them. |

### Application questions and interview preparation

- **Application questions:** paste a question and select **AI suggest**. A length written in the question is followed; **Set word limit** replaces it. The app counts the words itself, asks the AI once to rewrite if it misses, then shows ⚠️. Selecting **AI suggest** again replaces the answer.
- Questions about visas, salary, health and other personal matters are left for you to answer.
- **Interview prepare:** **Add question**, then **AI gen Question** (or type your own) and **AI gen Answer** for a STAR outline, one question at a time. A new question is different from the others on the list and clears that box’s old answer. Replacing your own words or an answer needs a second select.
- The AI is only used when you select an AI button. AI answers can be wrong.

### About Update

- It changes only the guidance the AI follows. The app itself does not change.
- The app comes with the career-ops 1.40.0 rules (`lib/career-ops-rules.json`, licence in `lib/career-ops-LICENSE.txt`). The Update page shows your version and the latest one.
- It reads two text files from career-ops (the "Scoring System" and "Professional Writing & ATS Compatibility" sections). Nothing from career-ops is run.
- The app's own rules, such as never inventing facts, come first.
- **Reset to built-in rules** on the same page goes back to the rules that came with the app.
- career-ops is by its own authors, under the MIT licence.

## Try it with test files

The `test-data` folder has a made-up CV (`test-resume.docx` and `test-resume.pdf`) and a made-up job advert (`test-job-description.txt`).

## Your privacy

- The app only listens on your own computer.
- When you use an AI feature, your CV text, the job description and your questions are sent to NVIDIA.
- Before sending the CV, the app removes email addresses, UK phone numbers, postcodes and LinkedIn links that it recognises. **It cannot find your name or street address. Remove those yourself.**
- **Update** downloads from GitHub and sends only the career-ops rule text to NVIDIA to explain it. Your CV is not sent.
- Your API key, CV and jobs are saved as plain files in the `data` folder. Do not share that folder.

## Limits

- AI answers can be wrong. Check every line before you apply.
- LinkedIn, Indeed and Glassdoor pages are never read automatically. Paste the job description.
- Scanned (picture) PDFs cannot be read.
- Downloaded files use a simple layout, not your original CV design.
- NVIDIA's free access is for testing and has usage limits.
- The LinkedIn and Indeed search filters may change; check that the results look right.

## If something goes wrong

- **Model not available (404):** the model name is in `data/config.json`. You can change it to another model from build.nvidia.com, then restart.
- **PDF reading is not set up:** run `npm install` in this folder, or upload a Word file.
- **Start again from nothing:** choose **Clear** in the left menu, then **Yes**. It deletes your CV, API key, jobs, search settings and downloaded rules; files you already downloaded stay. This does not cancel your key at NVIDIA; you can delete it on build.nvidia.com.

## Make the download package

On your Mac, run `./build-windows.sh`. It makes `../dist/find-my-job.zip` for Windows and Mac. PDF reading is included. Windows also gets Node.js inside the package; Mac users install it themselves. It needs:

- `node.exe` and `LICENSE` from the official Windows zip on nodejs.org, in `../downloads-node/node/`
- PDF reading set up here (run `./start.sh` once)

Your `data` folder (key, CV, jobs) is never put in the package. Send `find-my-job-guide.pdf` along with the zip.

## For developers

`npm test` runs the tests. They do not call NVIDIA.

## Releases

A push to `main` runs `.github/workflows/release.yml`: it runs the tests, builds the package and publishes it as a new release (`v1.0.<run number>`). If a test fails, nothing is released. A push that only changes the download page (`docs/index.html`) makes no release.

## Download page

`docs/index.html` is a Chinese and English page with the download button. The button always points at the newest release. GitHub Pages publishes it after each push to `main`. To set it up once: repository **Settings** → **Pages** → **Source**: **Deploy from a branch** → branch `main`, folder `/docs` → **Save**. The page is at https://jchodev.github.io/find-my-job/.

When the app changes, update `docs/guide.html` and this page together.
