package terraform

import "embed"

//go:embed site/*.tf site/.terraform.lock.hcl
var Files embed.FS
