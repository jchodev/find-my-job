# find-my-job

A small job search helper that runs on your own computer.

## Start

**Using the Windows package (`find-my-job-windows.zip`)?** Nothing to install. Follow `find-my-job-guide.pdf`.

**Running from this folder:**

1. Install **Node.js 24 or newer** (the LTS version) from https://nodejs.org. Do this once.
2. Windows: double-click **start.bat**. Mac: run `./start.sh` in Terminal, or double-click **start.command**.
3. Your browser opens the app. Keep the black window open while you use it.
4. Follow the steps on the first page to get a free NVIDIA API key.

The first start needs the internet to set up PDF reading.

## Use

| Page | What it does |
|---|---|
| **CV** | Remove your personal details first. Upload Word or PDF, create `cv.md`, check it, save it. The next two pages stay locked until you save it. |
| **Find Job** | Your tracker and your job titles (add or remove them, up to 20). Each title has buttons that open LinkedIn and Indeed searches. |
| **Add Job** | Add a job and paste its job description. |
| Score page | AI score from 1 to 5 with reasons, then a tailored CV and cover letter as Word or PDF. |

## Try it with test files

The `test-data` folder has a made-up CV (`test-resume.docx` and `test-resume.pdf`) and a made-up job advert (`test-job-description.txt`).

## Your privacy

- The app only listens on your own computer.
- When you use an AI feature, your CV text and the job description are sent to NVIDIA.
- Before sending the CV, the app removes email addresses, UK phone numbers, postcodes and LinkedIn links that it recognises. **It cannot find your name or street address. Remove those yourself.**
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
- **Start again from nothing:** choose **Clear** in the left menu (under Add Job), then **Yes**. It deletes your CV, API key, jobs and search settings; files you already downloaded stay. This does not cancel your key at NVIDIA; you can delete it on build.nvidia.com.

## Make the Windows package

On your Mac, run `./build-windows.sh`. It makes `../dist/find-my-job-windows.zip`, which includes Node.js and PDF reading, so the other person installs nothing. It needs:

- `node.exe` and `LICENSE` from the official Windows zip on nodejs.org, in `../downloads-node/node/`
- PDF reading set up here (run `./start.sh` once)

Your `data` folder (key, CV, jobs) is never put in the package. Send `find-my-job-guide.pdf` along with the zip.

## For developers

`npm test` runs the tests. They do not call NVIDIA.
