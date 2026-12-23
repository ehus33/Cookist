package server

import (
	"encoding/base64"
	"errors"
	"strings"
	"unicode/utf8"
)

type reactSiteDesign struct {
	Enabled bool   `json:"enabled"`
	Source  string `json:"source"`
	CSS     string `json:"css"`
	Script  string `json:"script,omitempty"`
}

func reactSiteActive(req deploymentRequest) bool {
	return req.React != nil && req.React.Enabled
}

func validateReactSite(req deploymentRequest, publishing bool) error {
	site := req.React
	if site == nil {
		return nil
	}
	if req.Template != "builder" {
		return errors.New("React code requires the builder template.")
	}
	if len(site.Source) > 32768 || len(site.CSS) > 32768 {
		return errors.New("App.tsx and styles.css must each fit within 32 KiB.")
	}
	if site.Enabled {
		if req.Dynamic != nil || len(req.Products) > 0 {
			return errors.New("React mode supports static sites only.")
		}
		for _, block := range req.Blocks {
			switch block.Type {
			case "heading", "text", "image", "button", "divider", "spacer":
			default:
				return errors.New("React mode supports static sites only.")
			}
		}
	}
	if !publishing || !site.Enabled {
		if site.Script != "" {
			return errors.New("Compiled React code is allowed only when publishing in React mode.")
		}
		return nil
	}
	if strings.TrimSpace(site.Source) == "" || site.Script == "" || len(site.Script) > 360000 {
		return errors.New("Publishing in React mode requires source and a compiled script within the site size limit.")
	}
	decoded, err := base64.StdEncoding.Strict().DecodeString(site.Script)
	if err != nil || !utf8.Valid(decoded) || base64.StdEncoding.EncodeToString(decoded) != site.Script {
		return errors.New("The compiled React script must be valid base64-encoded UTF-8.")
	}
	return nil
}

func renderReactSite(escapedTitle, script string) string {
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
		`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src data:; style-src 'unsafe-inline'; img-src https: data:; form-action 'none'; base-uri 'none'">` +
		`<meta name="referrer" content="no-referrer"><title>` + escapedTitle + `</title></head><body>` +
		`<div id="root"></div><noscript>This site requires JavaScript.</noscript><script src="data:text/javascript;base64,` + script + `"></script></body></html>`
}
