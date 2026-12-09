# PH CSA Estimator (Civil, Structural & Architectural)

Personal Philippine construction takeoff & cost estimating workstation built with **React + TypeScript + Vite + Tailwind CSS**. Runs 100% locally in your browser (with offline `localStorage` persistence + JSON backup) and is structured cleanly for future **Rust / Tauri** desktop packaging.

## Included Philippine CSA Takeoff Calculators (9 Trades — Multi-Mark Schedules)
Every calculator supports **multiple structure/member marks** in one schedule (e.g. `C1, C2`, `B1, B2`, `F1, F2, WF1`, `S1, SOG`, `W1, W2`, `R1, R2`) with element-type selection, per-mark breakdown, and 1-click **Add Combined** or **Split by Mark** into the Project BOQ.

- **Civil Works**
  - **Earthworks & Siteworks** (`Item 803 / 804`): Excavation (with soil swell factor), compacted backfill (with shrinkage), and 3/4" gravel bedding.
- **Structural Works**
  - **Concrete Mix** (`Item 900`): Max Fajardo 40 kg Portland Cement Class `AA / A / B / C` (1:1.5:3 to 1:3:6) + Ready-Mix Concrete (RMC) mode.
  - **Reinforcing Steel / Rebar** (`Item 902`): 2-way slab mesh, column/beam main bars + stirrups/ties, and direct bar schedule — outputs **kg**, commercial **6m / 7.5m / 9m / 12m pcs**, and **#16 G.I. tie wire**.
  - **Formworks & Scaffolding** (`Item 903`): Columns, beams, slab soffits, 4'×8' phenolic/ordinary plywood, framing lumber (`bd.ft`), nails, release oil, amortized over reusable cycles.
- **Architectural Works**
  - **CHB Masonry & Plastering** (`Item 1046 / 1027`): 4"/5"/6" CHB (12.5 pcs/m²), Class B (1:3) mortar, optional 10mm vertical/horizontal CHB reinforcement, and 1-side or 2-side smooth cement plastering.
  - **Floor & Wall Tiling** (`Item 1018`): PH commercial tile sizes (`30×30` to `60×120` & wood planks), 25 kg tile adhesive or conventional 25mm mortar bed, and 2 kg grout packs.
  - **Painting & Skimcoat** (`Item 1032`): Interior latex, exterior elastomeric, ceiling, wood/steel enamel (PH Boysen/Davies coverage), plus optional 20 kg skimcoat prep.
  - **Ceiling & Drywall** (`Item 1003`): Gypsum (`9mm/12mm`) & Fiber Cement (`4.5mm/6mm`) boards, double metal furring, carrying channels, wall angles, metal studs & tracks.
  - **Roofing & C-Purlins** (`Item 1014 / 1047`): Single-slope / Gable / Hip pitch slope factor (`sec θ`), Rib-Type or Tile-Span long-span G.I. sheets, 2.44m bended accessories, tekscrews, PE foam insulation, and optional 6m C-purlins.

## NSCP 2015 Rebar Cutting List & 1D Stock Optimizer
- **Proper Splices & Hooks:** Class B Tension & Compression lap splices for Grade 40 (275 MPa) / Grade 60 (415 MPa) and $f'_c$ 21/28 MPa, strict **300 mm minimum lap splice**, optional **1.3× top-bar factor**, **50/50 staggered splices** ($\ge 1.3 L_s$), **90° standard end hooks ($12d$)**, and **135° seismic stirrup hooks ($\max(6d, 75\text{ mm})$)**.
- **1D Cutting Stock Optimizer:** Compares `6.0m`, `7.5m`, `9.0m`, and `12.0m` commercial bars per diameter, outputs visual grouped cutting patterns, separates reusable offcuts from scrap, includes Roofing `6.0m` C-Purlins, and exports Excel-ready CSV & printable Steelman Cutting Sheets.

## Hybrid Estimation Modes
Switch any project seamlessly between:
1. **Private Contractor Mode**: Editable Mobilization, Overhead, Profit, Contingency, optional 12% VAT, and switchable **Unit Crew Rates** vs **% of Material Cost (Pakyaw)**.
2. **DPWH DUPA Mode**: DPWH Blue Book pay item tags, automatic **D.O. 197 OCM & Contractor's Profit brackets** by Total EDC (or manual override), and standard **5% VAT** on `(EDC + OCM + CP)`.

## Run Locally
```powershell
cd E:\AI-Workspace\PH-CSA-Estimator
npm install
npm run dev
```

## Verify Tests & Build
```powershell
npm test
npm run build
```

## Future Rust / Tauri Desktop Packaging
Because this app uses zero backend server dependencies and clean Vite static output (`dist/`), you can wrap it into a lightweight native Windows `.exe` later by installing Rust (`rustup`) + Tauri CLI (`npm install -D @tauri-apps/cli && npx tauri init`).
