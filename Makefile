UUID = gnomex-dock@gnomex
DOMAIN = gnomex-dock
EXTDIR = $(HOME)/.local/share/gnome-shell/extensions/$(UUID)
SCHEMA = schemas/org.gnome.shell.extensions.gnomex-dock.gschema.xml

# Only these ship. Docs, tests, scripts, and build files stay in the repo.
RUNTIME = extension.js prefs.js metadata.json stylesheet.css LICENSE CHANGELOG.md src engine animations prefs
TESTS = $(wildcard test/*.test.js)
SOURCES = extension.js prefs.js $(shell find src -name '*.js' | sort) $(shell find prefs -name '*.js' | sort)

.PHONY: all schemas install uninstall enable disable test lint check pack pot reload

all: schemas

# Local installs need the compiled file; extensions.gnome.org compiles it
# itself, so `make pack` leaves it out.
schemas:
	glib-compile-schemas schemas/

install:
	rm -rf $(EXTDIR)
	mkdir -p $(EXTDIR)/schemas
	cp -r $(RUNTIME) $(EXTDIR)/
	rm -f $(EXTDIR)/engine/API.md
	cp $(SCHEMA) $(EXTDIR)/schemas/
	glib-compile-schemas $(EXTDIR)/schemas/
	@if [ -d po ]; then for po in po/*.po; do \
		[ -e "$$po" ] || continue; \
		lang=$$(basename $$po .po); \
		mkdir -p $(EXTDIR)/locale/$$lang/LC_MESSAGES; \
		msgfmt $$po -o $(EXTDIR)/locale/$$lang/LC_MESSAGES/$(DOMAIN).mo; \
	done; fi
	@echo "Installed to $(EXTDIR)"
	@echo "On Wayland: log out/in, then: make enable"

# Zip for extensions.gnome.org: runtime files, CHANGELOG.md, and the schema XML only.
pack:
	gnome-extensions pack --force --out-dir=dist \
		--extra-source=src --extra-source=engine --extra-source=animations --extra-source=prefs \
		--extra-source=LICENSE --extra-source=CHANGELOG.md \
		--schema=$(SCHEMA) \
		$$( [ -d po ] && echo --podir=po ) \
		.
	@zip -d dist/$(UUID).shell-extension.zip 'engine/API.md' >/dev/null 2>&1 || true
	@echo "dist/$(UUID).shell-extension.zip"

pot:
	mkdir -p po
	xgettext --from-code=UTF-8 --language=JavaScript \
		--keyword=_ --keyword=N_ --keyword=ngettext:1,2 \
		--package-name=$(DOMAIN) -o po/$(DOMAIN).pot $(SOURCES)

uninstall:
	rm -rf $(EXTDIR)

enable:
	gnome-extensions enable $(UUID)

disable:
	gnome-extensions disable $(UUID)

# The tests use node:test; `bun test test/` runs them too.
test:
	node --test $(TESTS)
	node scripts/check-architecture.mjs

lint:
	npx --yes eslint@9 .

check: test lint

reload: install
	@echo "Wayland cannot restart the shell in-place. Log out and back in, then enable if needed."
