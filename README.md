# Notes Lab

App desktop de notas para estudar programação, redes, Kubernetes e segurança. Junta:

- **execução de código como no Jupyter**: blocos de código com saída salva na nota; Python mantém estado entre blocos;
- **links entre notas como no Obsidian**: `[[Título]]`, backlinks, grafo, renomear atualiza os links;
- **desenhos com Excalidraw** no meio da nota;
- **o "outro lado" da nota**: abre ao lado outras notas, PDFs, vídeos, imagens, vídeos do YouTube e a **tela das
  VMs** (com XFCE, para apps gráficos como o Wireshark);
- **um cofre de notas como no Obsidian**: uma pasta só, com pastas e arquivos de verdade (notas, imagens, PDFs,
  código), montada em `/workspace/notes` em todos os ambientes;
- **notas que rodam em ambientes isolados**: cada nota roda em exatamente um container Docker ou VM (`env:` no topo
  do arquivo; sem ele, no container padrão `main`). O código roda ali, na pasta da nota. O ambiente **liga sozinho
  quando você abre a nota e desliga quando você sai**.

Feito com Go + [Wails v2](https://wails.io) + React 19 + Tailwind 4.

## Rodando

Pré-requisitos (Linux): Go 1.26, Wails CLI, bun, Docker (seu usuário no grupo `docker`), `setfacl` (pacote `acl`), e
para VMs `qemu-system-x86_64`, `qemu-img`, `genisoimage` e acesso a `/dev/kvm`.

```sh
wails dev -tags webkit2_41          # desenvolvimento (hot reload)
wails build -tags webkit2_41        # gera build/bin/notes_lab
```

Na primeira execução o app cria o container `main` com a imagem `notes-lab/polyglot` (construída na hora se não
existir: alguns minutos, ~3 GB).

Os dados ficam em `~/.local/share/notes_lab` (ou em `$NOTES_LAB_HOME`):

| Caminho                        | Conteúdo                                                                  |
| ------------------------------ | ------------------------------------------------------------------------- |
| `vault/`                       | **o cofre**: notas (`.md`), pastas e arquivos; montado em `/workspace/notes` em todos os ambientes (outro lugar: `$NOTES_LAB_VAULT`) |
| `vault/assets/`                | desenhos (`*.excalidraw`) e imagens coladas/arrastadas                     |
| `vault/.notes-lab/`            | saídas dos blocos (`outputs/`) e arquivos alterados por nota (`changes/`)  |
| `sync.json`                    | configuração da sincronização com o GitHub (fora do cofre)                 |
| `workspaces/<ambiente>/`       | montado em `/workspace` no container/VM (arquivos do ambiente fora do cofre) |
| `backups/`                     | cópia das notas feita antes da migração para o cofre                       |
| `notes.db`                     | SQLite com os ambientes                                                   |
| `images/`                      | imagens cloud baixadas para as VMs (Ubuntu/Debian)                         |
| `vms/<id>/`                    | disco (overlay qcow2), cloud-init, `console.log`, pid, QMP                 |
| `id_ed25519`                   | chave SSH que o app usa para entrar nas VMs (usuário `lab`)                |

Como o cofre e os workspaces são diretórios do host, as notas (e o que o código gravar em `/workspace`) sobrevivem a
excluir ou recriar o container/VM. O cofre é uma pasta comum: dá para abri-lo no Obsidian ou num editor qualquer.

## Como funciona

### Notas (`internal/vault`)

Uma nota é um arquivo Markdown comum, legível em qualquer editor:

````markdown
---
id: 3f9c0a1b2c4d
env: lab-k8s        # onde o código roda (sem esta linha: no main)
---

Texto com [[Links]] para outras notas.

```python {id=a1b2c3d4}
print("bloco executável")
```

![[assets/e5f6a7b8.excalidraw]]
````

- o título é o nome do arquivo; pastas viram pastas na árvore à esquerda;
- cercas ``` com uma linguagem conhecida são blocos executáveis (o `{id=…}` liga o bloco à saída salva);
- desenhos ficam em arquivos `.excalidraw` (abrem no excalidraw.com);
- um índice em memória (links, backlinks, grafo, busca) é montado lendo os arquivos, e um watcher (fsnotify)
  acompanha mudanças feitas fora do app. Editar a nota com `vim` no terminal do container atualiza a nota aberta.

Links resolvem pelo título (ou `[[pasta/Título]]`), preferindo a mesma pasta. Links para notas
que não existem aparecem tracejados e criam a nota ao clicar, na mesma pasta da nota atual.

**Árvore à esquerda (o cofre)**: pastas e arquivos de verdade, como no Obsidian. Notas que rodam fora do `main`
mostram o ambiente ao lado do nome. Clicar num arquivo que não é nota (imagem, PDF, vídeo, código) abre numa aba.
Botão direito: nova nota/pasta, renomear, mover, trocar o ambiente da nota, terminal na pasta, excluir. Dá para
arrastar notas, arquivos e pastas para dentro de outras pastas (ou para a raiz). Nota nova numa pasta roda no
ambiente mais usado nela; `Ctrl+N` usa o da nota aberta.

**Ambiente da nota**: clique no chip do ambiente no topo da nota (ou "Ambiente:" no menu da árvore) para trocar;
o arquivo não sai do lugar, só muda o `env:`. Se o `env:` aponta para um ambiente que não existe, a nota roda no
`main` e aparece um aviso.

**Liga/desliga automático**: abrir uma nota (ou deixá-la aberta ao lado, abrir um terminal ou a tela da VM) liga o
ambiente dela. Quando nada mais o usa, ele desliga sozinho depois de ~20 s (container) ou ~90 s (VM), a não ser que
haja código rodando ou terminal aberto. Ambientes ligados pelo botão da tela de ambientes ficam fixados e só
desligam pelo botão. Fechar o app desliga os que não estão fixados.

**Painel à direita**:

- *Arquivos*: o sistema de arquivos do ambiente, aberto até a nota e com ela em destaque. O `/workspace` é lido
  do host, então aparece mesmo com o ambiente desligado. Clicar num arquivo mostra o conteúdo.
- *Alterações*: arquivos do ambiente criados ou alterados enquanto os blocos da nota rodavam, por exemplo tudo o
  que um `apt install` instalou. Depois de cada execução o app lista o que tem `ctime` mais novo que o início dela
  (`find / /workspace -xdev -cnewer`, com sudo nas VMs). Não detecta arquivos apagados, e o que outro processo
  alterar ao mesmo tempo também entra na lista.
- *Links*: backlinks e links da nota.
- Abas que você abre pelo **+** (ou clicando em links), lembradas entre sessões:
  - **outra nota**, editável lado a lado. Também abre com Alt+clique num `[[link]]` ou na árvore, ou com "Abrir
    ao lado" no menu;
  - **PDF** (pdf.js: zoom, volta à última página lida), **vídeo/áudio** (avançar, velocidade 0,75×–2×, continua de
    onde parou) e **imagens**. Os arquivos precisam estar no `/workspace`: clique na árvore, use um link relativo no
    texto (`[aula](aula.pdf)`) ou **Importar arquivo** (copia do computador para a pasta da nota);
  - **YouTube**: cole o link no + ou clique num link do YouTube no texto. O player abre embutido; alguns vídeos
    bloqueiam embed, e para esses há o botão "abrir no navegador";
  - **tela de uma VM** (noVNC).

### Interface (no estilo do Obsidian)

- **Faixa de ícones** à esquerda: busca rápida, nova nota, grafo, Claude, paleta de comandos, terminal, ambientes
  (com um ponto verde quando há algum ligado), início e atalhos.
- **Barra esquerda** com abas de ícone: *Arquivos* (o cofre), *Busca* (Ctrl+K) e *Tags*. Embaixo, o nome do app e os
  atalhos.
- **Área da nota**: cabeçalho com voltar/avançar, o caminho (`Pasta / Nota`), *Rodar tudo* e o menu **⋯** (terminal,
  mover, trocar ambiente, perguntar ao Claude, copiar caminho, excluir). O título fica dentro da nota e, logo abaixo,
  as **Propriedades** (tags, `env`, arquivo), recolhíveis. Largura de leitura confortável, como no Obsidian.
- **Painel direito** disponível em qualquer tela: na nota, as abas Arquivos, Alterações, Links, Claude e o que você
  abriu ao lado; fora da nota, o chat do Claude.
- **Barra de status** no canto inferior direito: backlinks, palavras, caracteres e o estado do ambiente da nota.
- Tema escuro com cinzas neutros e o roxo de destaque; a busca rápida e a paleta abrem no alto da tela.

### Abas, barras e atalhos

- **Abas acima da nota**, como num navegador. Cada aba tem o próprio histórico (voltar/avançar) e as abas ficam
  salvas entre sessões. Clicar numa nota abre na aba atual; Ctrl+clique ou o botão do meio abrem em nova aba;
  Alt+clique (ou Ctrl+Shift+clique) abre do outro lado. Isso vale para a árvore, os `[[links]]` e a busca. As abas
  podem ser arrastadas para reordenar.
- **Dividir a área central** (como no Obsidian): dois grupos de abas lado a lado, cada um com a própria barra de
  abas, voltar/avançar e a nota no mesmo layout. Arraste uma nota (ou arquivo) da árvore, ou uma aba, até a borda
  esquerda ou direita — o realce mostra o lado — ou solte na barra de abas do outro grupo. Também pelo botão
  direito numa nota/aba ("Dividir à direita/esquerda") ou com Ctrl+\ (Ctrl+Shift+\ para a esquerda), que passa a
  aba atual para o outro grupo. O grupo em que você clicou é o ativo: o painel direito, a barra de status e os
  atalhos (Ctrl+W, Ctrl+Tab, voltar/avançar, rodar tudo) valem para ele. O **+** do grupo abre uma aba com busca;
  o botão direito numa aba dele leva a aba para o outro grupo, troca o grupo de lado ou fecha o grupo.
- **Sem a barra de título do sistema**: a barra das abas (e o topo das barras laterais) arrasta a janela, duplo
  clique nela maximiza, e minimizar/maximizar/fechar ficam no canto superior direito, como no Obsidian.
- As **barras laterais recolhem**: Ctrl+B a esquerda, Ctrl+Alt+B a direita (ou os botões nos cantos da barra de abas).
- **Atalhos** (todos mudáveis em F1 → clique no atalho e aperte as teclas novas):

| | |
| --- | --- |
| Ctrl+P / Ctrl+O | abrir nota (busca aproximada; Ctrl+Enter nova aba, Shift+Enter ao lado; cria se não existir) |
| Ctrl+Shift+P | paleta de comandos |
| Ctrl+K | buscar no conteúdo (`#tag` filtra) |
| Ctrl+T / Ctrl+W / Ctrl+Shift+T | nova aba / fechar / reabrir a última fechada |
| Ctrl+\\ / Ctrl+Shift+\\ | passar a aba atual para a divisão à direita / à esquerda |
| Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+1…9 | trocar de aba |
| Alt+← / Alt+→ | voltar / avançar no histórico da aba |
| Ctrl+Shift+E | focar a árvore de notas (↑↓ ou j/k, → abre pasta, ← fecha/sobe, Enter abre, Esc volta à nota) |
| Ctrl+E | focar a nota |
| Ctrl+N | nova nota (em nova aba, na pasta da nota aberta) |
| Ctrl+Shift+3 | adicionar tag |
| Ctrl+Shift+Enter | rodar todos os blocos |
| Alt+T / Alt+C / Alt+D / Alt+I | novo bloco de texto / código / desenho / imagem abaixo do bloco atual (com Shift: acima) |
| Ctrl+Shift+↑ / ↓ | mover o bloco atual |
| Ctrl+` / Ctrl+J | mostrar/esconder o terminal |
| Ctrl+Alt+1/2/3 | painel direito: Arquivos / Alterações / Links |
| Ctrl+Shift+G / A / H | grafo / ambientes / início |
| Ctrl+Shift+L | chat com o Claude |

  Dentro do terminal e da tela da VM as teclas vão para o shell e para a VM: lá só valem a troca de abas e o Ctrl+`.
  Nos editores, `Ctrl+[`, `Ctrl+]`, `Ctrl+/` e `Alt+←/→` continuam sendo do editor.
  **Botão direito** na nota abre o menu dos blocos: inserir texto/código/desenho/imagem acima ou abaixo, mover e
  excluir o bloco (e copiar, se houver texto selecionado). O "bloco atual" dos atalhos é o que está em edição ou o
  último em que você clicou; sem nenhum, o bloco novo vai para o fim da nota.
  Também valem: `Ctrl+Enter` roda o bloco, `Shift+Enter` roda e vai para o próximo, `Esc` sai da edição do texto.

### Escrever texto (Live Preview, como no Obsidian)

Os blocos de texto ficam **sempre formatados**: títulos, negrito, itálico, links, `[[links]]`, #tags, listas,
tarefas (caixinha clicável), citações, tabelas e imagens aparecem prontos enquanto você escreve. A marcação
(`**`, `#`, `[[ ]]`, `![[ ]]`, `](url)`) só aparece na **linha do cursor**; com o cursor fora do bloco (ou `Esc`),
tudo fica renderizado. Clicar num link ou `[[link]]` fora da linha do cursor abre (Ctrl+clique: nova aba,
Alt+clique: ao lado); na linha do cursor, Ctrl+clique abre. Clicar numa imagem põe o cursor na linha dela (mostra o
`![[...]]`); Alt+clique abre a imagem do outro lado. Enter numa lista continua a lista.

**Barra de formatação** acima da nota (como o plugin *Editing Toolbar*): desfazer/refazer, limpar formatação,
títulos, negrito, itálico, tachado, sublinhado, destaque, código, link, `[[link]]`, tabela, linha, tarefa, listas e
citação. Esconde/mostra pelo menu "⋯" da nota ou pela paleta. Atalhos (com o cursor num bloco de texto eles têm
prioridade sobre os do app; todos mudáveis em F1, grupo *Formatação*):

| | |
| --- | --- |
| Ctrl+B / Ctrl+I / Ctrl+U | negrito / itálico / sublinhado |
| Ctrl+Shift+X / Ctrl+Shift+H | tachado / destaque (`==texto==`) |
| Ctrl+E / Ctrl+Alt+E | código no texto / bloco de código |
| Ctrl+1 … Ctrl+6 / Ctrl+0 | título 1…6 / texto normal |
| Ctrl+Shift+8 / Ctrl+Shift+7 | lista / lista numerada |
| Ctrl+L | tarefa (de novo: marca/desmarca) |
| Ctrl+Shift+. | citação |
| Ctrl+K / Ctrl+Shift+K | link `[texto](url)` / link para nota `[[…]]` |
| Ctrl+Shift+Space | limpar formatação |

### Imagens e arquivos nas notas

- **Colar** (Ctrl+V) um print ou uma imagem copiada: o arquivo vai para `assets/` (na pasta de notas do
  ambiente) e a nota ganha `![[assets/colado-AAAAMMDD-HHMMSS.png]]`, no cursor ou no fim da nota se nenhum
  bloco estiver em edição. Texto copiado que traga uma imagem junto (planilhas, por exemplo) cola como texto.
- **Arrastar** arquivos do gerenciador de arquivos para a nota: são copiados para `assets/` e entram onde
  caíram (no cursor do bloco em edição, no fim do bloco de texto ou num bloco novo depois de um bloco de código).
  Links e imagens arrastados de um navegador viram `![](url)`.
- **Alt+I** (ou botão direito → *Imagem abaixo…*) para escolher arquivos do computador.
- Sintaxe, como no Obsidian: `![[assets/x.png]]` (a partir da pasta de notas; `![[x.png]]` sozinho procura
  em `assets/`), `![[x.png|300]]` para a largura, `![legenda](figura.png)` relativo à pasta da nota (útil para
  imagens geradas por um bloco de código) e `![](https://…)`. Digitar `![[` sugere os anexos existentes.
- `[[aula.pdf]]` / `![[aula.pdf]]` viram um link que abre o arquivo do outro lado. Imagens abrem do outro lado com
  Alt+clique.
- Anexos não contam como links no grafo. Ao mover a nota para outro ambiente, as imagens que ela usa são copiadas
  junto (ficam também no original, pois outras notas podem usá-las).

### Tags

Como no Obsidian: `tags: [redes, k8s]` no frontmatter (o "+ tag" no topo da nota edita essa lista) e `#tag` em
qualquer lugar do texto (fora de código). Tags podem ser aninhadas (`#redes/tcp`), e buscar `#redes` inclui as
filhas. As #tags do texto viram chips clicáveis, o editor completa as tags existentes, e a barra esquerda tem uma
aba **Tags** com a árvore delas.

### Ambientes (`internal/env`)

**Containers**: `docker run -d --init -v <workspace>:/workspace ... tail -f /dev/null`. Containers com o mesmo nome
de rede ficam numa rede Docker própria e se acessam pelo nome. A opção *NET_ADMIN* libera iptables, tc e tcpdump.
Com Docker rootful, os arquivos criados como root no container ficariam só leitura no host. O app resolve isso com
uma ACL padrão no workspace (`setfacl -d -m u:<você>:rwX`).

A imagem padrão `notes-lab/polyglot` (Dockerfile em `docker.go`) traz Python, Node 24 + tsx, Java 21, Go, gcc/g++,
SQLite, ferramentas de rede e kubectl. Qualquer outra imagem do Docker Hub também funciona.

**VMs do VirtualBox**: o app não cria VMs; ele usa as que você já tem no VirtualBox. Em *Ambientes → Novo ambiente
→ VM do VirtualBox*, escolha a VM, o usuário dela e a senha (usada uma vez só, para instalar a chave SSH do app em
`~/.ssh/authorized_keys`; não é guardada). Com a opção marcada, o app também libera sudo sem senha para esse usuário
(`/etc/sudoers.d/notes-lab-user`), necessário para montar o cofre e instalar pacotes pelas notas. Depois disso:

- o app liga a VM sem janela (`VBoxManage startvm --type headless`). O botão **Tela** abre a tela na janela do próprio
  VirtualBox, e fechar essa janela não desliga a VM;
- o SSH vai por uma porta do host encaminhada na placa NAT (regra `notes-lab-ssh`, só em `127.0.0.1`). Se a primeira
  placa não for NAT, o app usa o IP que os Guest Additions informam (porta 22);
- o cofre e o workspace viram pastas compartilhadas do VirtualBox (`notes-lab-notes`, `notes-lab-workspace`),
  montadas com `vboxsf` em `/workspace/notes` e `/workspace`. O módulo `vboxsf` já vem no kernel Linux recente; se
  não vier, instale os Guest Additions. A VM precisa do servidor SSH (`openssh-server`);
- o desligamento automático **suspende** a VM (`savestate`): ela volta em segundos, do mesmo ponto. O botão
  *Desligar* desliga de verdade (botão de energia ACPI);
- excluir o ambiente não apaga a VM: o app só tira a regra de SSH e as pastas compartilhadas que criou (se a VM
  estiver ligada, termina quando ela desligar);
- VMs Windows ainda não rodam notas.

**VMs QEMU (versões anteriores)**: as VMs criadas pelo app antes continuam funcionando, mas não dá mais para criar
novas por ele. QEMU/KVM direto, sem libvirt e sem root.

- disco = overlay qcow2 sobre uma imagem cloud oficial (Ubuntu 24.04, Debian 12/13 "generic");
- configuração via cloud-init NoCloud: usuário `lab`/`lab`, sudo sem senha, chave SSH do app;
- o workspace é compartilhado por **9p** (`-virtfs ... security_model=mapped-xattr`) e montado em `/workspace`
  (entrada no `/etc/fstab`). As imagens Debian "genericcloud" não têm o módulo 9p; por isso o app usa as "generic";
- placa 1: NAT do QEMU com o SSH em `127.0.0.1:<porta>`. O código roda via SSH;
- placa 2 (opcional): **rede de laboratório**. VMs com o mesmo nome de rede compartilham um segmento L2
  (multicast UDP no loopback) com IP fixo em `10.77.X.0/24`, para montar clusters (kubeadm, k3s) e estudar redes;
- as VMs rodam com `-daemonize`, cada uma num escopo próprio do systemd de usuário (`systemd-run --user --scope`).
  Assim continuam ligadas depois que o app ou o terminal fecham. O desligamento é por ACPI via QMP.

**Tela da VM**: o QEMU expõe uma placa `virtio-vga` por VNC num socket unix. O app faz a ponte para o noVNC do
frontend por um servidor local (`internal/labsrv`, só `127.0.0.1`, com um token aleatório no caminho). O mesmo
servidor entrega os PDFs e vídeos (com Range) e a página do player do YouTube. Essa página precisa vir de
`http://127.0.0.1`, porque sem um Referer http(s) o YouTube recusa o embed (erro 153), e o app roda em `wails://`.
Sem interface gráfica aparece o console de texto (`lab`/`lab`). O botão **Interface gráfica**, ou a opção ao criar a
VM, instala XFCE + LightDM com login automático (~1–3 min). Junto vêm:
- um serviço que aplica a resolução pedida pelo app, para a tela da VM acompanhar o tamanho do painel;
- o Wireshark pré-configurado para capturar sem root: é só `sudo apt install wireshark` numa nota.

Entrar por fora: `ssh -i ~/.local/share/notes_lab/id_ed25519 -p <porta> lab@127.0.0.1` (a porta aparece no card).

**Instalar pacotes**: na primeira vez que liga, o app prepara o ambiente (`PrepareScript`). As execuções das notas
usam `APT_CONFIG` com `APT::Get::Assume-Yes`, então `apt install x` (com ou sem `sudo`) não aborta no "Deseja
continuar? [S/n]". Elas também usam `DEBIAN_FRONTEND=noninteractive` e `PIP_BREAK_SYSTEM_PACKAGES=1`. O sudo foi
configurado para manter essas variáveis. O terminal continua interativo.

**Excluir um ambiente** apaga o container/VM e o workspace dele. As notas ficam no cofre e as que rodavam nele passam
a rodar no `main` (o `env:` continua no arquivo: se um ambiente com o mesmo nome voltar, elas voltam para ele). O
`main` não pode ser excluído.

### Sincronização com o GitHub (`internal/gitsync`)

Ícone da nuvem na faixa da esquerda (ou *Sincronização com o GitHub…* na paleta). O cofre vira um repositório git
e cada sincronização grava as mudanças num commit, busca as do GitHub, junta e envia. Dá para **criar um
repositório privado** direto pela janela (usa o GitHub CLI, `gh`, já logado) ou colar a URL de um que já existe
(https ou SSH; se ele já tiver notas de outro computador, elas são trazidas e juntadas). Por padrão sincroniza
sozinho a cada 5 minutos e ao fechar o app; `Ctrl+Alt+S` sincroniza na hora.

- **Arquivos grandes** (livros, vídeos) acima do limite (padrão 25 MB; o GitHub recusa acima de 100 MB) não vão
  para o git: ficam num bloco do `.gitignore` gerenciado pelo app e continuam só neste computador. A janela lista
  esses arquivos e a árvore os marca com uma nuvem cortada. Um arquivo que cresce além do limite sai do git (fica no
  disco).
- **Conflitos** (a mesma nota mudou aqui e em outro computador): fica a versão daqui e a do GitHub vira uma cópia
  `Nome (conflito do GitHub AAAA-MM-DD HHMM).md` ao lado (com id novo). Nada é perdido.
- Não vão para o git: `.notes-lab/` (saídas dos blocos, alterações) e temporários. A configuração fica em
  `sync.json`, fora do cofre.

### Claude Code (`internal/claude`)

Botão **Claude** na barra esquerda, aba **Claude** no painel direito da nota, ou `Ctrl+Shift+L`: um chat com o
[Claude Code](https://claude.com/claude-code) que trabalha no cofre (diretório atual = cofre). Precisa do `claude`
instalado e logado no computador. Cada mensagem roda `claude -p --output-format stream-json`, retomando a sessão da
conversa (`--resume`), e o app mostra a resposta ao vivo, com as ferramentas usadas ("Leu…", "Editou…", "$ comando").
A nota aberta vai como contexto (dá para desmarcar), e o Claude conhece o formato das notas (frontmatter, `{id=}`
dos blocos, `[[links]]`). Modos: **Só ler** (`plan`), **Editar notas** (`acceptEdits`, o padrão: edita arquivos sem
perguntar, mas comandos de terminal ficam bloqueados) e **Tudo** (`bypassPermissions`). As conversas ficam salvas e
podem ser retomadas pelo histórico. Notas editadas pelo Claude atualizam na hora no app.

O botão de terminal no topo do chat (ou o comando *Claude Code no terminal* na paleta) abre o Claude Code completo,
interativo, num terminal do app, também no cofre.

### Cards do Anki (`internal/cards`)

Os cards ficam **dentro da nota**, numa cerca ```` ```anki ```` legível (e sincronizada com o GitHub junto com a nota):

````
```anki {id=k3j4}
P: Quantos passos tem o handshake do TCP?
R: Três: `SYN`, `SYN-ACK` e `ACK`.
^c-a1b2c3
```
````

- **Claude gera:** "⋯" da nota → "Gerar cards do Anki com o Claude" (ou "Gerar mais" no bloco). O Claude (Sonnet, esforço médio, sem ferramentas) lê o texto e o código da nota e cria cards **sucintos e atômicos** (uma ideia por card, pergunta com contexto, resposta curta, Markdown permitido), sem repetir os que já existem. Botão direito num trecho → "Gerar cards sobre este trecho".
- **Você escolhe:** selecione um trecho e use o botão direito → "Usar como pergunta de um card" (**Ctrl+Alt+P**) e depois selecione a resposta → "Usar como resposta do card" (**Ctrl+Alt+R**). A resposta completa o último card sem resposta.
- **Editar:** pergunta e resposta são editáveis no bloco; cards incompletos ficam marcados e não são exportados.
- **Página "Cards do Anki"** (ícone na barra da esquerda): junta as notas por tag, pasta ou todas, gera cards para as que ainda não têm, permite editar ali mesmo e exporta um baralho.
- **Exportar:** `.apkg` (abre direto no Anki; baralho com `::` para hierarquia, tags da nota com `/` virando `::`, campo "Fonte" com o título da nota) ou texto para Arquivo > Importar. O `^c-…` de cada card vira o guid da nota no Anki: reexportar depois de editar atualiza os cards em vez de duplicar.

### Grafo local

Aba no painel direito (**Ctrl+Alt+4**): a nota atual no centro e as notas ligadas a ela (vizinhas ou até 2 passos), com as notas ainda não criadas tracejadas. Clique abre, Ctrl+clique abre em nova aba, clicar numa nota não criada cria.

### Ditado (`internal/dictation`)

Fala para texto no estilo do Wispr Flow. **Segure Ctrl+Shift+D**, fale e solte: o texto entra onde estava o cursor (bloco de texto da nota, título, chat do Claude, busca). Um toque rápido liga e outro desliga; Esc cancela. Também há um microfone na barra de formatação (botão direito abre as opções) e na caixa de mensagem do Claude.

- **Gravação:** `pw-record` (PipeWire), ou `parecord`/`arecord`, em WAV 16 kHz mono, numa pasta dos dados do app; o arquivo é apagado depois de transcrito.
- **Transcrição no computador:** [faster-whisper](https://github.com/SYSTRAN/faster-whisper) num processo Python que fica com o modelo carregado (ele carrega enquanto você fala). O app procura `~/.local/share/whisper-venv/bin/python` (ou `$NOTES_LAB_WHISPER_PYTHON`, ou um `python3` com o pacote). Modelo padrão `small`; usa a GPU se as bibliotecas CUDA estiverem no mesmo ambiente do Python (`pip install nvidia-cublas-cu12 "nvidia-cudnn-cu12>=9,<10"`; o app põe as pastas delas no `LD_LIBRARY_PATH`), senão o processador. Numa GTX 1650, 31 s de fala levam ~1,8 s com o `small` e ~14 s com o `medium`. O título da nota e o texto antes do cursor vão como dica para o Whisper acertar termos.
- **Limpeza com o Claude:** só o texto (nunca o áudio) vai para `claude -p --model sonnet --effort medium` (ou Haiku, nas opções), sem ferramentas e numa pasta vazia, com o título da nota, o trecho antes do cursor e o destino (nota, campo de uma linha ou chat). Ele tira "ééé", "hum", "tipo", repetições e autocorreções, escreve notação em vez de extenso (WA = vermelho, NSW, X1) e, numa nota, formata em Markdown (títulos, listas, tarefas, negrito, código, tabelas). Se o Claude falhar, responder em vez de limpar ou cortar parte da fala, o texto entra como foi ouvido, com um aviso. O Sonnet (padrão) erra menos siglas e notação e não corta a fala; o Haiku é um pouco mais rápido.
- **Opções** (paleta: "Opções do ditado"): modelo do Whisper, limpeza ligada/desligada, modelo da limpeza e idioma, em `dictation/config.json`.
- Teste sem microfone: `NOTES_LAB_DICTATION_FAKE=fala.wav` faz um WAV fazer o papel do microfone; `NOTES_LAB_DICTATION_WAV=fala.wav go test ./internal/dictation -run Real -v` testa Whisper e Claude de ponta a ponta.

### Execução (`internal/runner`)

- O diretório atual é a **pasta da nota** (como o Jupyter faz com o notebook), então os arquivos gerados ficam ao
  lado da nota e aparecem na árvore.
- **Blocos avulsos**: o código vai para um arquivo temporário e roda com o comando da linguagem (`languages.go`),
  em `setsid`. Assim, **Cancelar** mata o grupo de processos inteiro, inclusive os filhos.
- **Python** usa um kernel persistente por nota (`kernel.go`): variáveis, imports e funções valem entre blocos, e a
  última expressão é exibida. Cancelar envia SIGINT (`KeyboardInterrupt`) sem perder o estado. Mover a nota para
  outro ambiente reinicia o kernel lá.
- A saída chega ao vivo (`run:chunk`/`run:done`) e fica salva em `.notes-lab/outputs` (até 256 KB por bloco).

Linguagens: Bash, sh, Python, JavaScript, TypeScript, Java, Go, C, C++, Rust, Ruby, PHP, Lua, Perl, SQL (SQLite em
`./lab.sqlite`) e Kubernetes YAML (`kubectl apply -f`).

### Migração da versão anterior

Na primeira execução desta versão:

- as notas que estavam no SQLite viram arquivos `.md`, no primeiro ambiente a que estavam ligadas ou no `main`.
  As tabelas antigas ficam como `legacy_*`;
- um ambiente seu chamado `main` é renomeado (ex.: `main-vm`);
- containers antigos são convertidos na primeira vez que ligam: o estado é salvo com `docker commit` (os pacotes
  instalados ficam), o volume `/workspace` é copiado para o host e o container é recriado;
- VMs ligadas antes desta versão precisam ser desligadas e ligadas de novo para montar o `/workspace` e ter tela.

Na versão do **cofre único**:

- as notas de `workspaces/<ambiente>/notes` vão para o cofre (antes, tudo é copiado para
  `backups/notas-antes-do-cofre-<data>/`). As de ambientes que não são o `main` ganham `env: <nome>`. Se o mesmo
  caminho existir em dois ambientes, o segundo ganha o nome do ambiente no fim (`Nota (geral).md`) e os links e
  embeds das notas dele são ajustados;
- containers criados antes são recriados na primeira vez que ligam, com `docker commit` (os pacotes instalados
  ficam), para montar o cofre em `/workspace/notes`. VMs ligadas antes são reiniciadas ao rodar a primeira nota.

A pasta de anexos passou de `attachments/` para **`assets/`**: na abertura do app os arquivos são movidos e os links
das notas (`![[attachments/…]]`, `](attachments/…)`) reescritos. As notas que mudam são copiadas antes para
`backups/notas-antes-de-assets-<data>/`. Se o mesmo nome já existir em `assets/` com outro conteúdo, o arquivo
antigo ganha ` (attachments)` no nome.

## Estrutura

```
main.go, app.go           monta os serviços, hooks ambiente↔notas, migração
internal/vault            notas em arquivos: formato .md, índice, watcher, links, grafo, busca, alterações
internal/notes            serviço de notas exposto ao frontend
internal/env              Docker, VirtualBox (VBoxManage + SSH + vboxsf), VMs QEMU antigas, Manager (main, workspaces, liga/desliga automático) e Service
internal/claude           chat com o Claude Code (claude -p em stream-json, no cofre)
internal/files            navegação no sistema de arquivos do ambiente (árvore à direita), importar arquivos
internal/labsrv           servidor local: arquivos com Range, player do YouTube, ponte websocket → VNC das VMs
internal/runner           execução de blocos, kernel Python, registro de arquivos alterados
internal/terminal         terminais interativos
internal/store            SQLite: ambientes (e leitura das notas antigas)
frontend/src/components   NoteEditor, NotesTree, RightPanel (EnvFileTree, ChangesView, FileViewer, abas abertas),
                          viewers/ (PdfViewer, MediaViewer, YouTubeViewer, VncViewer), blocos, TerminalPanel
frontend/src/pages        Home, NotePage, EnvironmentsPage, GraphPage, ScreenPage (tela da VM em tela cheia)
```

## Testes

```sh
go test ./internal/vault/ ./internal/store/                      # formato .md, índice, watcher, mover, migração
go test -tags integration ./internal/runner/ -v                  # containers reais: pasta da nota, apt sem -y,
                                                                 # alterações, cancelar, trocar ambiente, migração,
                                                                 # container antigo → cofre, liga/desliga automático
NOTES_LAB_HOME=/tmp/nl go test -tags "vm integration" ./internal/runner/ -run TestVM -v -timeout 30m
                                                                 # 2 VMs reais: rede de laboratório, 9p, sudo apt
                                                                 # (NOTES_LAB_VM_IMAGE=ubuntu-24.04 para Ubuntu)
NOTES_LAB_HOME=/tmp/nl NOTES_LAB_SHOT=/tmp/tela.png go test -tags "vm integration" ./internal/runner/ -run TestVMDesktop -v
                                                                 # instala o XFCE, testa a ponte VNC e salva a tela
NOTES_LAB_HOME=/tmp/nl NOTES_LAB_VBOX_VM=<uuid> NOTES_LAB_VBOX_USER=<usuário> NOTES_LAB_VBOX_PASS=<senha> \
  go test -tags "vbox integration" ./internal/runner/ -run TestVirtualBox -v
                                                                 # VM descartável do VirtualBox: chave, sudo, vboxsf,
                                                                 # rodar notas, suspender e retomar
```

## Limitações conhecidas / próximos passos

- Só Python tem kernel com estado; os outros rodam um processo novo por bloco (os arquivos persistem).
- Programas que leem do teclado (`input()`, `read`) recebem EOF: ainda não há entrada interativa nos blocos.
- A aba Alterações não mostra arquivos apagados e atribui à nota tudo o que mudou durante a execução, mesmo que
  outro processo tenha feito a mudança.
- Sem saída rica (imagens/HTML como `display()` do Jupyter); a saída é texto com cores ANSI.
- Rede de containers e rede de laboratório das VMs são separadas (Docker bridge × multicast do QEMU).
- Sem port forwarding extra da VM para o host (só o SSH); dá pra usar `ssh -L`.
- Containers não têm tela (só VMs). Copiar e colar com a VM é só no sentido app → VM ("digitar texto").
- Vídeos tocam pelo GStreamer do sistema (WebKitGTK); formatos sem codec instalado não abrem.
- O WebCodecs (`VideoDecoder` etc.) é desligado no `index.html`. No WebKitGTK sem GPU (o padrão do Wails), criar um
  decodificador aborta o processo da página quando o GStreamer escolhe o decodificador da NVIDIA. O noVNC fazia
  isso ao carregar.
