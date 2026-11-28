param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.com\z')]
    [string]$Domain,

    [switch]$RegisterInSandbox
)

$ErrorActionPreference = 'Stop'
$account = $env:NAMECHEAP_SANDBOX_USERNAME
$key = $env:NAMECHEAP_SANDBOX_API_KEY
$clientIP = $env:NAMECHEAP_SANDBOX_CLIENT_IP
$parsedIP = $null
if (-not $account -or -not $key -or -not [System.Net.IPAddress]::TryParse($clientIP, [ref]$parsedIP) -or
    $parsedIP.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork) {
    throw 'Set NAMECHEAP_SANDBOX_USERNAME, NAMECHEAP_SANDBOX_API_KEY and the allowlisted NAMECHEAP_SANDBOX_CLIENT_IP (IPv4).'
}

$parameters = @{
    ApiUser = $account
    UserName = $account
    ApiKey = $key
    ClientIp = $clientIP
}

function Invoke-SandboxCommand([string]$Command, [hashtable]$Fields, [string]$ResultName) {
    $argsBody = $parameters.Clone()
    $argsBody.Command = $Command
    foreach ($field in $Fields.Keys) { $argsBody[$field] = $Fields[$field] }
    try {
        $response = Invoke-WebRequest -Method Post -UseBasicParsing -TimeoutSec 15 -MaximumRedirection 0 `
            -Uri 'https://api.sandbox.namecheap.com/xml.response' -Body $argsBody `
            -ContentType 'application/x-www-form-urlencoded'
        if ($response.StatusCode -ne 200) { throw 'Unexpected HTTP status.' }
        $settings = New-Object System.Xml.XmlReaderSettings
        $settings.DtdProcessing = [System.Xml.DtdProcessing]::Prohibit
        $settings.MaxCharactersInDocument = 65536
        $inputReader = New-Object System.IO.StringReader ([string]$response.Content)
        try {
            $xmlReader = [System.Xml.XmlReader]::Create($inputReader, $settings)
            try {
                $document = New-Object System.Xml.XmlDocument
                $document.XmlResolver = $null
                $document.Load($xmlReader)
            } finally { $xmlReader.Dispose() }
        } finally { $inputReader.Dispose() }
    } catch {
        throw "Namecheap Sandbox $Command could not be confirmed. Check the sandbox account before retrying registration."
    }

    $ns = New-Object System.Xml.XmlNamespaceManager ($document.NameTable)
    $ns.AddNamespace('nc', 'http://api.namecheap.com/xml.response')
    $root = $document.SelectSingleNode('/nc:ApiResponse', $ns)
    if ($null -eq $root -or $root.GetAttribute('Status') -ne 'OK') {
        throw "Namecheap Sandbox rejected $Command. Check the sandbox account and IPv4 allowlist."
    }
    $result = $root.SelectSingleNode("nc:CommandResponse[@Type='$Command']/nc:$ResultName", $ns)
    if ($null -eq $result -or $result.GetAttribute('Domain') -ne $Domain) {
        throw "Namecheap Sandbox did not confirm $Command for the requested domain."
    }
    return ,$result
}

$Domain = $Domain.ToLowerInvariant()
$result = Invoke-SandboxCommand 'namecheap.domains.check' @{ DomainList = $Domain } 'DomainCheckResult'
if ($result.GetAttribute('Available') -notin @('true', 'false') -or
    $result.GetAttribute('IsPremiumName') -notin @('true', 'false')) {
    throw 'Namecheap Sandbox did not return an availability result for the requested domain.'
}
$available = $result.GetAttribute('Available') -eq 'true'
$premium = $result.GetAttribute('IsPremiumName') -eq 'true'
$registered = $false
if ($RegisterInSandbox) {
    if (-not $available -or $premium) { throw 'Select an available, non-premium .com sandbox test domain.' }
    $fields = @{ DomainName = $Domain; Years = '1' }
    $contact = @{
        FirstName = 'Sandbox'; LastName = 'Tester'; Address1 = '123 Test Street'
        City = 'Seattle'; StateProvince = 'WA'; PostalCode = '98101'; Country = 'US'
        Phone = '+1.2065550100'; EmailAddress = 'sandbox@example.com'
    }
    foreach ($role in @('Registrant', 'Tech', 'Admin', 'AuxBilling')) {
        foreach ($field in $contact.Keys) { $fields[$role + $field] = $contact[$field] }
    }
    $created = Invoke-SandboxCommand 'namecheap.domains.create' $fields 'DomainCreateResult'
    if ($created.GetAttribute('Registered') -ne 'true') { throw 'Sandbox registration was not confirmed.' }
    $registered = $true
}
[PSCustomObject]@{
    Domain = $Domain
    AvailableAtCheck = $available
    Premium = $premium
    RegisteredInSandbox = $registered
    Environment = 'Namecheap Sandbox'
}
