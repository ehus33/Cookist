package server

import (
	"strings"
	"testing"
)

func TestReactSiteValidation(t *testing.T) {
	for _, tt := range []struct {
		name       string
		publishing bool
		site       reactSiteDesign
		block      string
		wantError  string
	}{
		{name: "incomplete private draft", site: reactSiteDesign{Enabled: true}},
		{name: "compiled draft", site: reactSiteDesign{Enabled: true, Script: "YWJj"}, wantError: "only when publishing"},
		{name: "oversized source", site: reactSiteDesign{Source: strings.Repeat("é", 16385)}, wantError: "32 KiB"},
		{name: "visual fallback with forms", publishing: true, block: "contact", site: reactSiteDesign{Source: "unfinished"}},
		{name: "active forms", publishing: true, block: "contact", site: reactSiteDesign{Enabled: true}, wantError: "static sites only"},
		{name: "missing bundle", publishing: true, site: reactSiteDesign{Enabled: true, Source: "export default App"}, wantError: "compiled script"},
		{name: "unsafe script attribute", publishing: true, site: reactSiteDesign{Enabled: true, Source: "export default App", Script: `" onerror="`}, wantError: "base64"},
		{name: "oversized bundle", publishing: true, site: reactSiteDesign{Enabled: true, Source: "export default App", Script: strings.Repeat("YWJj", 90001)}, wantError: "size limit"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			req := deploymentRequest{Template: "builder", React: &tt.site}
			if tt.block != "" {
				req.Blocks = []pageBlock{{Type: tt.block}}
			}
			err := validateReactSite(req, tt.publishing)
			if tt.wantError == "" && err != nil || tt.wantError != "" && (err == nil || !strings.Contains(err.Error(), tt.wantError)) {
				t.Fatalf("got %v, want %q", err, tt.wantError)
			}
		})
	}
}
