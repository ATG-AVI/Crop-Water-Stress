# Before the Wilt

Pre-symptomatic crop water-stress detection from RGB and thermal images. SRM major project, Batch 2.

**Open the app:** double-click `index.html`. Nothing to install, no internet needed.

| Path | What it is |
|---|---|
| `index.html`, `app/` | Web app. `pipeline.js` is the method, `simulate.js` makes the demo plants, `results.js` holds the real results of the second Kaggle run |
| `app/sample/` | One real, already aligned soybean photo and thermal grid to try in "Your images". Use 30 °C and 35% humidity, the chamber's settings; actual air readings were not logged |
| `kaggle/train.ipynb` | Training and evaluation of baselines and the proposed model |
| `docs/week-1-report.html` | Week 1 deliverables. Print to PDF from the browser |
| `docs/first-run-results.csv` | Results of the first Kaggle run, kept for the record |
| `docs/progress-log.md` | Daily report your teacher asks for |
| `tests/` | `node --test tests/*.test.js` |

## Get real results

1. On kaggle.com, create a notebook and import `kaggle/train.ipynb`. Attach the dataset's `picam` photos and raw thermal `.npy` files as input.
2. Turn on Internet, choose a GPU if your account has one, then Save Version with Save & Run All.
3. Check the alignment picture in section 7 before trusting the numbers.
4. Download `results.js`, put it in `app/`, and reload the app.

The live demo uses simulated plants and says so on screen. Never quote its numbers as project results.

Dataset: Bentancor et al. 2026, soybean under water deficit, CC BY-SA 4.0, doi:10.17632/n4cbs5kd8v.2. The files in `app/sample/` are adapted from it (aligned and cropped) and keep that licence.
