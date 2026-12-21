// Apple's ls/print.c prints permissions first, then inheritance flags. With -n a
// principal is an uppercase UUID, including IDs outside the usual UUID versions.
const common = [
  "delete",
  "readattr",
  "writeattr",
  "readextattr",
  "writeextattr",
  "readsecurity",
  "writesecurity",
  "chown",
];
const filePermissions = new Set([...common, "read", "write", "execute", "append"]);
const directoryPermissions = new Set([
  ...common,
  "list",
  "add_file",
  "search",
  "add_subdirectory",
  "delete_child",
]);
const directoryFlags = new Set(["file_inherit", "directory_inherit", "only_inherit"]);

const denial =
  /^\s*(\d+): (?:(?:user|group):\S+|[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}) (?:inherited )?deny (\S+)$/u;

const deniesOnly = (rule: string, index: number, directory: boolean) => {
  const [, printedIndex, list] = denial.exec(rule) ?? [];
  if (printedIndex !== String(index) || !list) return false;
  const permissions = directory ? directoryPermissions : filePermissions;
  const [first = "", ...rest] = list.split(",");
  if (!permissions.has(first)) return false;
  let flags = false;
  for (const token of rest) {
    if (token === "limit_inherit" || (directory && directoryFlags.has(token))) flags = true;
    else if (flags || !permissions.has(token)) return false;
  }
  return true;
};

// ls -ldne prints one numbered line per ACE. A deny cannot add access. Unknown lines fail closed.
export const macAccess = (listing: string) => {
  const [entry = "", ...rules] = listing.replace(/\n$/u, "").split("\n");
  if (!/^[d-][rwxstST-]{9}[+@ ]\s*\S/u.test(entry)) return "unknown";
  if (entry[10] === "+" && !rules.length) return "unknown";
  return rules.every((rule, index) => deniesOnly(rule, index, entry[0] === "d"))
    ? "private"
    : "grant";
};

// Windows PowerShell uses the .NET Framework overloads that install the security descriptor at creation.
// The only input from the caller is a literal path. No value, private bytes or caller environment reaches this process.
export const windows = String.raw`
$ErrorActionPreference = 'Stop'
$path = $env:STORE_PATH
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$directory = $env:STORE_KIND -eq 'directory'
if ($env:STORE_ACTION -eq 'create') {
  if ($directory) {
    $acl = [Security.AccessControl.DirectorySecurity]::new()
  } else {
    $acl = [Security.AccessControl.FileSecurity]::new()
  }
  $acl.SetOwner($sid)
  $acl.SetAccessRuleProtection($true, $false)
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'Allow'))
  if ($directory) {
    $null = [IO.Directory]::CreateDirectory($path, $acl)
  } else {
    try {
      $stream = [IO.FileStream]::new($path, [IO.FileMode]::CreateNew, [Security.AccessControl.FileSystemRights]::Write, [IO.FileShare]::None, 4096, [IO.FileOptions]::None, $acl)
      $stream.Dispose()
    } catch {
      if (($_.Exception.GetBaseException().HResult -band 65535) -in 80,183) { 'exists'; exit }
      throw
    }
  }
  'created'
  exit
}
if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) { 'unknown'; exit }
if ($directory) {
  $acl = [IO.Directory]::GetAccessControl($path)
} else {
  $acl = [IO.File]::GetAccessControl($path)
}
$owner = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
$trusted = @($sid.Value,'S-1-5-18','S-1-5-32-544','S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
$raw = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(),0)
if (($trusted -notcontains $owner) -or ($null -eq $raw.DiscretionaryAcl)) { 'unknown'; exit }
$private = ($owner -eq $sid.Value) -and $acl.AreAccessRulesProtected
$allows = $false
foreach ($ace in $raw.DiscretionaryAcl) {
  if ($ace.AceType -eq 'AccessDenied') { continue }
  if ($ace.AceType -ne 'AccessAllowed') { 'unknown'; exit }
  $who = $ace.SecurityIdentifier.Value
  if ($ace.IsInherited -or $who -ne $sid.Value) { $private = $false }
  if ($ace.AceFlags -band [Security.AccessControl.AceFlags]::InheritOnly) { continue }
  if ($who -eq $sid.Value) { $allows = $true }
  # Outside the store a reader must not be able to replace a child or rewrite the ACL.
  if (($trusted -notcontains $who) -and ($ace.AccessMask -band 0x500D0150)) { 'grant'; exit }
}
if ($private -and $allows) { 'private' } else { 'trusted' }
`;
