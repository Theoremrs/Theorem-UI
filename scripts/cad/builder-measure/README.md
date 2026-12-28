# Hosted CAD builder observations

The path-filtered PR workflow runs two independent ubuntu-24.04 jobs per
unit at the PR head. Compare the two JSON records and SHA-256 lines for each
unit. The capture number, runner image and GitHub job metadata belong to the
run record. Retain all four observations, including disagreements. Runner
packages use the image's LLVM 18 executables when available and install the
LLVM 18 Ubuntu packages otherwise. Actual version, content,
loaded libraries and C search roots participate in the measurement.

The workflow provisions the declared target Rust and builds only the
wasm-bindgen CLI, with host Rust 1.96.1 and the registry package's locked
resolution. The measurement includes the packaged lock and installed
executable. Hosted execution still needs to confirm LLVM 18 availability,
that rustup serves both exact toolchains and the WASM std component, that
both locked CLI releases build with 1.96.1, and that the observed closures
and installed bytes match across fresh jobs. The hosted image can roll.

A future miss job can reuse `measure()` and `fingerprint()` with this same
setup immediately before the build. Compare to the reviewed digest and fail
closed on mismatch. Bind the observed Rust toolchain to Cargo with an explicit
toolchain selection and use the measured clang, archiver and unit-specific
bindgen paths. For Studio bind the measured gzip on PATH. Version output alone
cannot establish equality. The source recipe digest covers the checked-in
build script, including its profile and generator arguments. The clang dry
trace samples the WASM driver defaults. A real build still needs to record
effective Cargo config, flags, subprocess paths and invocations, C include
and linker arguments, and lock resolution after assembling the pinned upstream
workspace. Record any additional reachable tool or library before adopting
the fingerprint as the build oracle.

This workflow does not exercise CAD compilation, skip-on-hit, per-unit miss
isolation, browser qualification, release storage or publication permissions.
AC01 still needs the clean assembled build, pin tamper and notice inventory.
AC02 still needs independent source and builder reachability checks against
the integrated identity. AC03 still needs observed compiler invocations,
elapsed time and resources for cold, hit, relevant and irrelevant candidates
in real CI and isolated storage. AC04 still needs the live permission and
candidate substitution checks.

## Comparing against a subsequent recipe

`build_script` hashes the checked-in script observed at this run's head.
It is recipe evidence and participates in the complete measurement hash.
When comparing tool identity across recipes, compare the tool and closure
fields separately from this script digest. A planned Studio gzip recipe
change requires a new script digest even when the gzip executable, its
libraries, and the rest of the toolchain are identical. Verify the effective
gzip arguments in the subsequent real build.

Both scripts use Node to read declarations. The observation records the
actual Node executable reported by the runtime, its version and its loaded
libraries. It also records the host C compiler's selected GCC `collect2`
bytes and loaded libraries when the compiler resolves one. Tool paths stay
local. Setup failures report a fixed stage and exit code. Measurement failures
report a fixed component and a subprocess exit code or timeout when available.
