# stack.md

Detect the toolchain before any command: the manifest and lockfile in the directory decide it. Do not assume a language.

## Rules
- Use the ecosystem CLI for every project, dependency, build, and generate action. Never hand-edit a manifest's dependency section, a lockfile, or generated output.
- Check the tool exists first: `command -v <tool>`. Missing → report and stop; do not hand-write the file instead.
- One package manager per ecosystem, chosen by the lockfile. Never mix npm/yarn/pnpm, pip/uv/poetry, or Maven/Gradle in one project.
- Record the exact command you ran in the issue run log, so a human can see the file was generated.
- Generated artifacts (bundles, build output, codegen) are never edited directly: change the source, run the generator.
- Before marking `review`: test and lint must pass. If the repo has no lint script or tool, write `[no lint script]`; never claim lint passed.
- Java has no add-dependency CLI: edit `pom.xml`/`build.gradle(.kts)`, then resolve it with `mvn dependency:resolve` or `./gradlew dependencies --write-locks`. Note the exception in the run log.

## Toolchains

| Language | Detect | Scaffold | Deps | Test | Lint/format | Lockfile |
|---|---|---|---|---|---|---|
| Node | `package.json` | `pnpm init` | `pnpm add` / `add -D` / `remove` | `pnpm test` | `eslint`, `prettier` via script | `pnpm-lock.yaml` |
| Go | `go.mod` | `go mod init <module>` | `go get`, `go mod tidy` | `go test ./...` | `go vet`, `gofmt` | `go.sum` |
| Rust | `Cargo.toml` | `cargo new` | `cargo add` / `remove` | `cargo test` | `cargo clippy`, `cargo fmt` | `Cargo.lock` |
| Python | `pyproject.toml` | `uv init` | `uv add` / `remove` | `uv run pytest` | `ruff check`, `ruff format` | `uv.lock` |
| PHP | `composer.json` | `composer init` | `composer require` / `remove` | `composer test` | `phpcs`, `php-cs-fixer` | `composer.lock` |
| Java | `pom.xml` / `build.gradle(.kts)` | `mvn archetype:generate` / `gradle init` | edit build file, then `mvn dependency:resolve` / `./gradlew dependencies --write-locks` | `mvn test` / `./gradlew test` | `spotless`, `checkstyle` | Gradle `--write-locks` |

## Notes
- Use the project's wrapper when present (`./gradlew`, `./mvnw`, `uv run`, `pnpm exec`), not a global install.
- Explain each new command and flag once, in the tutorial (Develop).
