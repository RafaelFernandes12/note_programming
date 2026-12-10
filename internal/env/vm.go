package env

import (
	"bufio"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"errors"
	"fmt"
	"hash/fnv"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"golang.org/x/crypto/ssh"

	"notes_lab/internal/config"
	"notes_lab/internal/store"
)

const (
	vmUser     = "lab"
	vmMountTag = "workspace"
	vmNotesTag = "notes" // o cofre de notas, montado em /workspace/notes
)

// vmPrepareScript monta o workspace (9p) em /workspace e grava no fstab, além
// do PrepareScript comum. Roda com sudo dentro da VM.
const vmPrepareScript = PrepareScript + `if ! grep -qs ' /workspace ' /proc/mounts; then
  grep -qs '^` + vmMountTag + ` ' /etc/fstab || echo '` + vmMountTag + ` /workspace 9p trans=virtio,version=9p2000.L,msize=262144,nofail 0 0' >> /etc/fstab
  modprobe 9pnet_virtio 2>/dev/null
  mount /workspace 2>&1 || exit 3
fi
[ "$(stat -c %U /workspace 2>/dev/null)" = ` + vmUser + ` ] || chown ` + vmUser + `:` + vmUser + ` /workspace
if ! grep -qs ' /workspace/notes ' /proc/mounts; then
  grep -qs '^` + vmNotesTag + ` ' /etc/fstab || echo '` + vmNotesTag + ` /workspace/notes 9p trans=virtio,version=9p2000.L,msize=262144,nofail 0 0' >> /etc/fstab
  mkdir -p /workspace/notes
  mount /workspace/notes 2>&1 || exit 4
fi
[ "$(stat -c %U /workspace/notes 2>/dev/null)" = ` + vmUser + ` ] || chown ` + vmUser + `:` + vmUser + ` /workspace/notes
`

// BaseImage é uma imagem "cloud" oficial, que aceita configuração via cloud-init.
type BaseImage struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	URL        string `json:"url"`
	Downloaded bool   `json:"downloaded"`
}

var baseImages = []BaseImage{
	{ID: "ubuntu-24.04", Name: "Ubuntu 24.04 LTS", URL: "https://cloud-images.ubuntu.com/noble/current/noble-server-cloudimg-amd64.img"},
	{ID: "debian-13", Name: "Debian 13 (Trixie)", URL: "https://cloud.debian.org/images/cloud/trixie/latest/debian-13-generic-amd64.qcow2"},
	{ID: "debian-12", Name: "Debian 12 (Bookworm)", URL: "https://cloud.debian.org/images/cloud/bookworm/latest/debian-12-generic-amd64.qcow2"},
}

// VMs controla máquinas virtuais QEMU/KVM sem precisar de root nem libvirt.
//
// Cada VM tem:
//   - uma placa NAT (rede "user" do QEMU) com o SSH encaminhado para 127.0.0.1:<porta>;
//   - opcionalmente uma placa na "rede de laboratório": um segmento L2 compartilhado
//     por todas as VMs com o mesmo nome de rede (multicast UDP no loopback), com IP fixo.
//
// As VMs rodam com -daemonize, então continuam vivas se o app for fechado.
type VMs struct {
	paths  config.Paths
	signer ssh.Signer
	pubKey string

	mu        sync.Mutex
	clients   map[string]*ssh.Client // id -> conexão SSH pronta
	waiting   map[string]bool        // id -> já há uma goroutine esperando o SSH
	downloads map[string]*sync.Mutex // imagem base -> lock (VMs criadas juntas baixam uma vez só)
}

func NewVMs(p config.Paths) (*VMs, error) {
	signer, pub, err := loadOrCreateKey(p.SSHKey)
	if err != nil {
		return nil, fmt.Errorf("chave SSH: %w", err)
	}
	return &VMs{paths: p, signer: signer, pubKey: pub, clients: map[string]*ssh.Client{}, waiting: map[string]bool{}, downloads: map[string]*sync.Mutex{}}, nil
}

func (v *VMs) Available() error {
	for _, bin := range []string{"qemu-system-x86_64", "qemu-img", "genisoimage"} {
		if _, err := exec.LookPath(bin); err != nil {
			return fmt.Errorf("%s não encontrado no PATH", bin)
		}
	}
	return nil
}

func (v *VMs) KVM() bool {
	f, err := os.OpenFile("/dev/kvm", os.O_RDWR, 0)
	if err != nil {
		return false
	}
	f.Close()
	return true
}

func (v *VMs) BaseImages() []BaseImage {
	out := make([]BaseImage, len(baseImages))
	for i, b := range baseImages {
		_, err := os.Stat(v.imagePath(b.ID))
		b.Downloaded = err == nil
		out[i] = b
	}
	return out
}

func (v *VMs) imagePath(id string) string { return filepath.Join(v.paths.Images, id+".qcow2") }
func (v *VMs) dir(e *store.Environment) string {
	return filepath.Join(v.paths.VMs, e.ID)
}
func (v *VMs) file(e *store.Environment, name string) string { return filepath.Join(v.dir(e), name) }

// DownloadImage baixa a imagem base, reportando o progresso em bytes.
func (v *VMs) DownloadImage(id string, progress func(done, total int64)) error {
	var img *BaseImage
	for i := range baseImages {
		if baseImages[i].ID == id {
			img = &baseImages[i]
		}
	}
	if img == nil {
		return fmt.Errorf("imagem base desconhecida: %s", id)
	}
	v.mu.Lock()
	l, ok := v.downloads[id]
	if !ok {
		l = &sync.Mutex{}
		v.downloads[id] = l
	}
	v.mu.Unlock()
	l.Lock()
	defer l.Unlock()

	dst := v.imagePath(id)
	if _, err := os.Stat(dst); err == nil {
		return nil // outra VM terminou de baixar enquanto esperávamos
	}
	res, err := http.Get(img.URL)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("download de %s: HTTP %d", img.URL, res.StatusCode)
	}
	tmp := dst + ".part"
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	pr := &progressReader{r: res.Body, total: res.ContentLength, fn: progress}
	if _, err := io.Copy(f, pr); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, dst)
}

type progressReader struct {
	r     io.Reader
	done  int64
	total int64
	last  time.Time
	fn    func(done, total int64)
}

func (p *progressReader) Read(b []byte) (int, error) {
	n, err := p.r.Read(b)
	p.done += int64(n)
	if time.Since(p.last) > 300*time.Millisecond || err == io.EOF {
		p.last = time.Now()
		p.fn(p.done, p.total)
	}
	return n, err
}

// LabSubnet devolve o prefixo /24 usado pela rede de laboratório (ex.: "10.77.42").
func LabSubnet(network string) string {
	h := fnv.New32a()
	h.Write([]byte(strings.ToLower(network)))
	return fmt.Sprintf("10.77.%d", 1+h.Sum32()%250)
}

func labMcast(network string) string {
	h := fnv.New32a()
	h.Write([]byte("mcast:" + strings.ToLower(network)))
	s := h.Sum32()
	return fmt.Sprintf("230.77.%d.%d:%d", (s>>8)&0xff, s&0xff, 30000+s%5000)
}

func macFor(e *store.Environment, nic byte) string {
	h := fnv.New32a()
	h.Write([]byte(e.ID))
	s := h.Sum32()
	return fmt.Sprintf("52:54:%02x:%02x:%02x:%02x", byte(s>>16), byte(s>>8), byte(s), nic)
}

// Create prepara o disco (overlay sobre a imagem base) e o cloud-init.
func (v *VMs) Create(e *store.Environment, log func(string)) error {
	if err := v.Available(); err != nil {
		return err
	}
	base := v.imagePath(e.Image)
	if _, err := os.Stat(base); err != nil {
		log("Baixando a imagem base " + e.Image + " (só na primeira vez)…")
		lastPct := -1
		if err := v.DownloadImage(e.Image, func(done, total int64) {
			if total > 0 {
				if pct := int(done * 100 / total); pct/5 != lastPct/5 {
					lastPct = pct
					log(fmt.Sprintf("  %d%% (%d/%d MB)", pct, done>>20, total>>20))
				}
			}
		}); err != nil {
			return err
		}
	}
	if err := os.MkdirAll(v.dir(e), 0o755); err != nil {
		return err
	}
	disk := v.file(e, "disk.qcow2")
	if _, err := os.Stat(disk); err != nil {
		log(fmt.Sprintf("Criando disco de %d GB…", e.DiskGB))
		out, err := exec.Command("qemu-img", "create", "-f", "qcow2", "-F", "qcow2", "-b", base, disk, fmt.Sprintf("%dG", e.DiskGB)).CombinedOutput()
		if err != nil {
			return fmt.Errorf("qemu-img: %s", strings.TrimSpace(string(out)))
		}
	}
	log("Gerando configuração cloud-init…")
	return v.writeSeed(e)
}

func (v *VMs) writeSeed(e *store.Environment) error {
	host := slug(e.Name)
	userData := fmt.Sprintf(`#cloud-config
hostname: %s
manage_etc_hosts: true
users:
  - name: %s
    gecos: notes lab
    sudo: ALL=(ALL) NOPASSWD:ALL
    shell: /bin/bash
    lock_passwd: false
    plain_text_passwd: %s
    ssh_authorized_keys:
      - %s
ssh_pwauth: false
`, host, vmUser, vmUser, strings.TrimSpace(v.pubKey))

	metaData := fmt.Sprintf("instance-id: %s\nlocal-hostname: %s\n", e.ID, host)

	netCfg := fmt.Sprintf(`version: 2
ethernets:
  nat0:
    match:
      macaddress: "%s"
    dhcp4: true
`, macFor(e, 1))
	if e.Network != "" && e.IP != "" {
		netCfg += fmt.Sprintf(`  lab0:
    match:
      macaddress: "%s"
    dhcp4: false
    addresses: [%s/24]
`, macFor(e, 2), e.IP)
	}

	seedDir := v.file(e, "seed")
	if err := os.MkdirAll(seedDir, 0o755); err != nil {
		return err
	}
	for name, content := range map[string]string{"user-data": userData, "meta-data": metaData, "network-config": netCfg} {
		if err := os.WriteFile(filepath.Join(seedDir, name), []byte(content), 0o644); err != nil {
			return err
		}
	}
	out, err := exec.Command("genisoimage", "-quiet", "-output", v.file(e, "seed.iso"), "-volid", "cidata", "-joliet", "-rock",
		filepath.Join(seedDir, "user-data"), filepath.Join(seedDir, "meta-data"), filepath.Join(seedDir, "network-config")).CombinedOutput()
	if err != nil {
		return fmt.Errorf("genisoimage: %s", strings.TrimSpace(string(out)))
	}
	return nil
}

func freePort() (int, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port, nil
}

// pid devolve o pid do QEMU se a VM estiver rodando, ou 0.
func (v *VMs) pid(e *store.Environment) int {
	raw, err := os.ReadFile(v.file(e, "qemu.pid"))
	if err != nil {
		return 0
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil || pid <= 0 {
		return 0
	}
	if syscall.Kill(pid, 0) != nil {
		return 0
	}
	cmdline, _ := os.ReadFile(fmt.Sprintf("/proc/%d/cmdline", pid))
	if !strings.Contains(string(cmdline), e.ID) {
		return 0 // pid reaproveitado por outro processo
	}
	return pid
}

func (v *VMs) SSHPort(e *store.Environment) int {
	raw, err := os.ReadFile(v.file(e, "ssh.port"))
	if err != nil {
		return 0
	}
	p, _ := strconv.Atoi(strings.TrimSpace(string(raw)))
	return p
}

// Status: stopped | booting | running.
func (v *VMs) Status(e *store.Environment) string {
	if v.pid(e) == 0 {
		v.dropClient(e.ID)
		return "stopped"
	}
	v.mu.Lock()
	_, ready := v.clients[e.ID]
	v.mu.Unlock()
	if ready {
		return "running"
	}
	v.waitSSHAsync(e)
	return "booting"
}

// Start liga a VM. O workspace do host é compartilhado com a VM via 9p
// (virtio-9p, security_model=mapped-xattr: no host os arquivos são do usuário
// que roda o app; o dono/permissões vistos pela VM ficam em xattrs).
func (v *VMs) Start(e *store.Environment, workspace string, log func(string)) error {
	if v.pid(e) != 0 {
		return nil
	}
	if _, err := os.Stat(v.file(e, "disk.qcow2")); err != nil {
		if err := v.Create(e, log); err != nil {
			return err
		}
	}
	port, err := freePort()
	if err != nil {
		return err
	}
	if err := os.WriteFile(v.file(e, "ssh.port"), []byte(strconv.Itoa(port)), 0o644); err != nil {
		return err
	}
	accel := "tcg"
	cpu := "max"
	if v.KVM() {
		accel, cpu = "kvm", "host"
	} else {
		log("Aviso: /dev/kvm indisponível, a VM vai rodar emulada (bem mais lenta).")
	}
	_ = os.Remove(v.file(e, "qmp.sock"))
	_ = os.Remove(v.file(e, "vnc.sock"))
	args := []string{
		"-name", slug(e.Name) + ",process=notes-lab-" + e.ID,
		"-machine", "q35,accel=" + accel,
		"-cpu", cpu,
		"-smp", strconv.Itoa(e.CPUs),
		"-m", strconv.Itoa(e.MemoryMB),
		"-drive", "file=" + v.file(e, "disk.qcow2") + ",if=virtio,format=qcow2",
		"-drive", "file=" + v.file(e, "seed.iso") + ",if=virtio,format=raw,readonly=on",
		"-netdev", fmt.Sprintf("user,id=nat0,hostfwd=tcp:127.0.0.1:%d-:22", port),
		"-device", "virtio-net-pci,netdev=nat0,mac=" + macFor(e, 1),
		"-device", "virtio-rng-pci",
		// tela: placa virtio-vga exportada por VNC num socket unix (o app faz a ponte
		// para o noVNC do frontend); o tablet USB deixa o mouse alinhado no VNC
		"-vga", "none",
		"-device", "virtio-vga,xres=1600,yres=900",
		"-device", "qemu-xhci",
		"-device", "usb-tablet",
		"-vnc", "unix:" + v.file(e, "vnc.sock"),
		"-virtfs", "local,path=" + workspace + ",mount_tag=" + vmMountTag + ",security_model=mapped-xattr,id=ws0",
		"-virtfs", "local,path=" + v.paths.Vault + ",mount_tag=" + vmNotesTag + ",security_model=mapped-xattr,id=ws1",
		"-display", "none",
		"-serial", "file:" + v.file(e, "console.log"),
		"-qmp", "unix:" + v.file(e, "qmp.sock") + ",server=on,wait=off",
		"-pidfile", v.file(e, "qemu.pid"),
		"-daemonize",
	}
	if e.Network != "" {
		args = append(args,
			"-netdev", "socket,id=lab0,mcast="+labMcast(e.Network)+",localaddr=127.0.0.1",
			"-device", "virtio-net-pci,netdev=lab0,mac="+macFor(e, 2))
	}
	log(fmt.Sprintf("Iniciando a VM (%d vCPU, %d MB, SSH em 127.0.0.1:%d)…", e.CPUs, e.MemoryMB, port))
	out, err := qemuCommand(e, args).CombinedOutput()
	if err != nil {
		return fmt.Errorf("qemu: %s", strings.TrimSpace(string(out)))
	}
	v.waitSSHAsync(e)
	return nil
}

// qemuCommand monta o comando que liga a VM. Com -daemonize o QEMU sai da árvore
// de processos do app, mas continua no mesmo cgroup: fechar o terminal (ou o
// systemd encerrar o escopo do app) mataria a VM junto. Por isso, quando há um
// systemd de usuário, a VM roda num escopo próprio (systemd-run --user --scope).
func qemuCommand(e *store.Environment, args []string) *exec.Cmd {
	if _, err := exec.LookPath("systemd-run"); err == nil && os.Getenv("XDG_RUNTIME_DIR") != "" {
		if _, err := os.Stat(filepath.Join(os.Getenv("XDG_RUNTIME_DIR"), "systemd", "private")); err == nil {
			unit := fmt.Sprintf("notes-lab-vm-%s-%d", e.ID[:8], time.Now().Unix())
			full := append([]string{"--user", "--scope", "--quiet", "--collect", "--unit", unit, "--", "qemu-system-x86_64"}, args...)
			return exec.Command("systemd-run", full...)
		}
	}
	return exec.Command("qemu-system-x86_64", args...)
}

func (v *VMs) waitSSHAsync(e *store.Environment) {
	v.mu.Lock()
	if v.waiting[e.ID] {
		v.mu.Unlock()
		return
	}
	v.waiting[e.ID] = true
	v.mu.Unlock()
	go func() {
		defer func() {
			v.mu.Lock()
			delete(v.waiting, e.ID)
			v.mu.Unlock()
		}()
		_, _ = v.WaitReady(e, 10*time.Minute)
	}()
}

// WaitReady espera o SSH da VM aceitar a chave (o cloud-init já criou o usuário).
func (v *VMs) WaitReady(e *store.Environment, timeout time.Duration) (*ssh.Client, error) {
	deadline := time.Now().Add(timeout)
	for {
		if c := v.client(e.ID); c != nil {
			return c, nil
		}
		if v.pid(e) == 0 {
			return nil, errors.New("a VM não está rodando (veja console.log no diretório da VM)")
		}
		port := v.SSHPort(e)
		if port > 0 {
			cfg := &ssh.ClientConfig{
				User:            vmUser,
				Auth:            []ssh.AuthMethod{ssh.PublicKeys(v.signer)},
				HostKeyCallback: ssh.InsecureIgnoreHostKey(), // VM local criada pelo próprio app
				Timeout:         5 * time.Second,
			}
			c, err := ssh.Dial("tcp", fmt.Sprintf("127.0.0.1:%d", port), cfg)
			if err == nil {
				v.mu.Lock()
				if old, ok := v.clients[e.ID]; ok {
					c.Close()
					c = old
				} else {
					v.clients[e.ID] = c
					go func(id string, c *ssh.Client) { // detecta queda da conexão
						_ = c.Wait()
						v.mu.Lock()
						if v.clients[id] == c {
							delete(v.clients, id)
						}
						v.mu.Unlock()
					}(e.ID, c)
				}
				v.mu.Unlock()
				return c, nil
			}
		}
		if time.Now().After(deadline) {
			return nil, errors.New("tempo esgotado esperando o SSH da VM")
		}
		time.Sleep(2 * time.Second)
	}
}

func (v *VMs) client(id string) *ssh.Client {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.clients[id]
}

func (v *VMs) dropClient(id string) {
	v.mu.Lock()
	if c, ok := v.clients[id]; ok {
		c.Close()
		delete(v.clients, id)
	}
	v.mu.Unlock()
}

// Stop pede desligamento via ACPI (QMP) e força se a VM não desligar.
func (v *VMs) Stop(e *store.Environment) error {
	pid := v.pid(e)
	if pid == 0 {
		return nil
	}
	v.dropClient(e.ID)
	_ = qmp(v.file(e, "qmp.sock"), "system_powerdown")
	for range 60 {
		if v.pid(e) == 0 {
			return nil
		}
		time.Sleep(500 * time.Millisecond)
	}
	_ = qmp(v.file(e, "qmp.sock"), "quit")
	time.Sleep(time.Second)
	if v.pid(e) != 0 {
		return syscall.Kill(pid, syscall.SIGKILL)
	}
	return nil
}

func (v *VMs) Remove(e *store.Environment) error {
	if pid := v.pid(e); pid != 0 {
		_ = syscall.Kill(pid, syscall.SIGKILL)
		time.Sleep(500 * time.Millisecond)
	}
	v.dropClient(e.ID)
	return os.RemoveAll(v.dir(e))
}

func qmp(sock, command string) error {
	c, err := net.DialTimeout("unix", sock, 2*time.Second)
	if err != nil {
		return err
	}
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(5 * time.Second))
	r := bufio.NewReader(c)
	if _, err := r.ReadString('\n'); err != nil { // saudação
		return err
	}
	if _, err := fmt.Fprintln(c, `{"execute":"qmp_capabilities"}`); err != nil {
		return err
	}
	if _, err := r.ReadString('\n'); err != nil {
		return err
	}
	_, err = fmt.Fprintf(c, "{\"execute\":%q}\n", command)
	return err
}

func (v *VMs) Target(e *store.Environment) (Target, error) {
	c, err := v.WaitReady(e, 10*time.Minute)
	if err != nil {
		return nil, err
	}
	return &vmTarget{c: c, label: e.Name}, nil
}

// Console devolve o final do log serial da VM (útil quando o boot falha).
func (v *VMs) Console(e *store.Environment, maxBytes int64) string {
	f, err := os.Open(v.file(e, "console.log"))
	if err != nil {
		return ""
	}
	defer f.Close()
	if st, err := f.Stat(); err == nil && st.Size() > maxBytes {
		_, _ = f.Seek(-maxBytes, io.SeekEnd)
	}
	b, _ := io.ReadAll(f)
	return string(b)
}

func (v *VMs) Dir(e *store.Environment) string { return v.dir(e) }

// HasWorkspace diz se a VM em execução foi ligada com o compartilhamento do
// workspace e do cofre de notas (VMs ligadas por versões antigas do app
// precisam ser reiniciadas).
func (v *VMs) HasWorkspace(e *store.Environment) bool {
	pid := v.pid(e)
	if pid == 0 {
		return true
	}
	cmdline, _ := os.ReadFile(fmt.Sprintf("/proc/%d/cmdline", pid))
	return strings.Contains(string(cmdline), "mount_tag="+vmMountTag) && strings.Contains(string(cmdline), "mount_tag="+vmNotesTag)
}

// HasDisplay diz se a VM em execução foi ligada com a tela (VNC).
func (v *VMs) HasDisplay(e *store.Environment) bool {
	pid := v.pid(e)
	if pid == 0 {
		return true
	}
	cmdline, _ := os.ReadFile(fmt.Sprintf("/proc/%d/cmdline", pid))
	return strings.Contains(string(cmdline), "vnc.sock")
}

// VNCSocket é o socket unix do VNC da VM.
func (v *VMs) VNCSocket(e *store.Environment) string { return v.file(e, "vnc.sock") }

// HasDesktop diz se a interface gráfica já foi instalada pelo app.
func (v *VMs) HasDesktop(e *store.Environment) bool {
	_, err := os.Stat(v.file(e, "desktop"))
	return err == nil
}

// desktopScript instala o XFCE com login automático do usuário lab. Também deixa
// o Wireshark pronto para capturar sem root quando for instalado.
const desktopScript = `set -eo pipefail
export DEBIAN_FRONTEND=noninteractive
echo "==> apt-get update"
apt-get update -q
echo "==> instalando XFCE e LightDM (pode levar alguns minutos)"
apt-get install -y -q --no-install-recommends xfce4 xfce4-terminal lightdm lightdm-gtk-greeter   xserver-xorg-core xserver-xorg-input-libinput dbus-x11 at-spi2-core fonts-dejavu-core adwaita-icon-theme   mousepad thunar 2>&1 | { grep -vE '^(Get|Selecting|Preparing|Unpacking|Setting up|Processing|\(Reading)' || true; }
# navegador só no Debian (no Ubuntu o pacote firefox puxa o snap)
apt-get install -y -q --no-install-recommends firefox-esr >/dev/null 2>&1 || true
echo "==> login automático"
mkdir -p /etc/lightdm/lightdm.conf.d
printf '[Seat:*]
autologin-user=` + vmUser + `
autologin-session=xfce
user-session=xfce
' > /etc/lightdm/lightdm.conf.d/50-notes-lab.conf
groupadd -f autologin && usermod -aG autologin ` + vmUser + `
echo "==> resolução acompanha o tamanho da janela do app"
cat > /usr/local/bin/notes-lab-resize <<'EOF2'
#!/bin/sh
# chamado pelo udev quando a placa virtio-gpu anuncia um novo tamanho (o app pediu)
export DISPLAY=:0 XAUTHORITY=/home/` + vmUser + `/.Xauthority
out=$(xrandr 2>/dev/null | awk '/ connected/{print $1; exit}')
[ -n "$out" ] && xrandr --output "$out" --auto
EOF2
chmod +x /usr/local/bin/notes-lab-resize
# o udev roda comandos num sandbox sem acesso ao X: ele só dispara um serviço
printf '[Unit]\nDescription=Ajusta a resolução ao tamanho pedido pelo Notes Lab\n[Service]\nType=oneshot\nExecStartPre=/bin/sleep 0.3\nExecStart=/usr/local/bin/notes-lab-resize\n' > /etc/systemd/system/notes-lab-resize.service
echo 'ACTION=="change", SUBSYSTEM=="drm", TAG+="systemd", ENV{SYSTEMD_WANTS}="notes-lab-resize.service"' > /etc/udev/rules.d/90-notes-lab-resize.rules
systemctl daemon-reload
udevadm control --reload || true
echo "wireshark-common wireshark-common/install-setuid boolean true" | debconf-set-selections
groupadd -f wireshark && usermod -aG wireshark ` + vmUser + `
systemctl set-default graphical.target
systemctl restart lightdm || systemctl start lightdm
echo "==> pronto"
`

// InstallDesktop instala a interface gráfica pela conexão SSH, repassando o log.
func (v *VMs) InstallDesktop(e *store.Environment, log func(string)) error {
	c, err := v.WaitReady(e, 10*time.Minute)
	if err != nil {
		return err
	}
	s, err := c.NewSession()
	if err != nil {
		return err
	}
	defer s.Close()
	pr, pw := io.Pipe()
	s.Stdout, s.Stderr = pw, pw
	done := make(chan struct{})
	go func() {
		sc := bufio.NewScanner(pr)
		for sc.Scan() {
			if l := strings.TrimSpace(sc.Text()); l != "" {
				log(l)
			}
		}
		close(done)
	}()
	err = s.Run("sudo -n bash -c " + ShellQuote(desktopScript))
	pw.Close()
	<-done
	if err != nil {
		return fmt.Errorf("instalação da interface gráfica falhou: %w", err)
	}
	return os.WriteFile(v.file(e, "desktop"), []byte(time.Now().Format(time.RFC3339)), 0o644)
}

// Prepare monta o /workspace e configura instalações sem interação.
func (v *VMs) Prepare(e *store.Environment) error {
	c, err := v.WaitReady(e, 10*time.Minute)
	if err != nil {
		return err
	}
	s, err := c.NewSession()
	if err != nil {
		return err
	}
	defer s.Close()
	out, err := s.CombinedOutput("sudo -n sh -c " + ShellQuote(vmPrepareScript))
	if err != nil {
		return fmt.Errorf("%v: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

type vmTarget struct {
	c     *ssh.Client
	label string
}

func (t *vmTarget) Name() string    { return t.label }
func (t *vmTarget) Workdir() string { return containerWorkdir }

func (t *vmTarget) Start(script string) (Proc, error) {
	s, err := t.c.NewSession()
	if err != nil {
		return nil, err
	}
	p := &sshProc{s: s}
	if p.stdin, err = s.StdinPipe(); err != nil {
		return nil, err
	}
	if p.stdout, err = s.StdoutPipe(); err != nil {
		return nil, err
	}
	if p.stderr, err = s.StderrPipe(); err != nil {
		return nil, err
	}
	if err := s.Start("sh -c " + ShellQuote(script)); err != nil {
		return nil, err
	}
	return p, nil
}

func (t *vmTarget) Shell(cols, rows int, cwd string) (Shell, error) {
	s, err := t.c.NewSession()
	if err != nil {
		return nil, err
	}
	modes := ssh.TerminalModes{ssh.ECHO: 1, ssh.TTY_OP_ISPEED: 38400, ssh.TTY_OP_OSPEED: 38400}
	if err := s.RequestPty("xterm-256color", rows, cols, modes); err != nil {
		s.Close()
		return nil, err
	}
	in, _ := s.StdinPipe()
	out, _ := s.StdoutPipe()
	s.Stderr = nil
	if err := s.Start(shellCmd(cwd)); err != nil {
		s.Close()
		return nil, err
	}
	return &sshShell{s: s, in: in, out: out}, nil
}

type sshProc struct {
	s      *ssh.Session
	stdin  io.WriteCloser
	stdout io.Reader
	stderr io.Reader
}

func (p *sshProc) Stdin() io.WriteCloser { return p.stdin }
func (p *sshProc) Stdout() io.Reader     { return p.stdout }
func (p *sshProc) Stderr() io.Reader     { return p.stderr }
func (p *sshProc) Close() error          { return p.s.Close() }
func (p *sshProc) Wait() (int, error) {
	err := p.s.Wait()
	var ee *ssh.ExitError
	if errors.As(err, &ee) {
		return ee.ExitStatus(), nil
	}
	var missing *ssh.ExitMissingError
	if errors.As(err, &missing) {
		return -1, nil
	}
	if err != nil {
		return -1, err
	}
	return 0, nil
}

type sshShell struct {
	s   *ssh.Session
	in  io.WriteCloser
	out io.Reader
}

func (s *sshShell) Read(p []byte) (int, error)  { return s.out.Read(p) }
func (s *sshShell) Write(p []byte) (int, error) { return s.in.Write(p) }
func (s *sshShell) Resize(cols, rows int) error { return s.s.WindowChange(rows, cols) }
func (s *sshShell) Wait() error                 { return s.s.Wait() }
func (s *sshShell) Close() error                { return s.s.Close() }

func loadOrCreateKey(path string) (ssh.Signer, string, error) {
	if raw, err := os.ReadFile(path); err == nil {
		signer, err := ssh.ParsePrivateKey(raw)
		if err != nil {
			return nil, "", err
		}
		return signer, string(ssh.MarshalAuthorizedKey(signer.PublicKey())), nil
	}
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return nil, "", err
	}
	block, err := ssh.MarshalPrivateKey(priv, "notes-lab")
	if err != nil {
		return nil, "", err
	}
	if err := os.WriteFile(path, pem.EncodeToMemory(block), 0o600); err != nil {
		return nil, "", err
	}
	signer, err := ssh.NewSignerFromKey(priv)
	if err != nil {
		return nil, "", err
	}
	pub := string(ssh.MarshalAuthorizedKey(signer.PublicKey()))
	_ = os.WriteFile(path+".pub", []byte(pub), 0o644)
	return signer, pub, nil
}
