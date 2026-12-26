# Yowza brand font

Never redistribute [Blaze Type](https://blazetype.eu) Yowza/Soft. Private `OpenWhispr/brand-assets` supplies ignored `.otf` files through dev/build’s `npm run download:brand-fonts` using `GH_TOKEN`, `GITHUB_TOKEN` or `gh auth token`. Without access, downloads skip silently. `src/brandFonts.ts` registers available faces. Bundled Noto Sans covers missing files.
