# Painel de Matrículas — gestão de dados do Censo Escolar (Apps Script)

## Arquivos
| Arquivo | Onde vai no Apps Script |
|---|---|
| `Codigo.gs` | Arquivo de script `Código.gs` (substitua o conteúdo) |
| `Index.html` | Arquivo HTML chamado exatamente **Index** |
| `appsscript.json` | Manifesto (Configurações do projeto > "Mostrar arquivo appsscript.json") |

## Instalação (10 minutos)
1. Crie uma **Planilha Google** nova. Menu **Extensões > Apps Script**.
2. Cole o `Codigo.gs`; crie o HTML `Index` (Arquivo > Novo > HTML) e cole o `Index.html`; cole o `appsscript.json`.
3. Salve, volte à planilha, recarregue a página. Aparece o menu **Painel do Censo**.
4. **Painel do Censo > 1. Instalar / preparar planilha** (autorize quando pedir). Em seguida o próprio Google pergunta **a senha que você quer para o MASTER** (usuário: `master`, mínimo 6 caracteres). Não existe senha temporária.
5. **Implantar > Nova implantação > Aplicativo da Web**: Executar como **Eu** · Quem tem acesso **Qualquer pessoa**.
   (O controle de acesso é feito pelo login do próprio sistema, por isso "Qualquer pessoa".)
6. Abra o endereço e entre como `master` com a senha que você escolheu.

Esqueceu a senha do MASTER? Na planilha: **Painel do Censo > 2. Definir (ou trocar) a senha do MASTER**. Só o dono da planilha consegue.

Ao alterar o código depois: Implantar > Gerenciar implantações > Editar > Nova versão.

## Senhas dos usuários (sem senha temporária)
- Em **Usuários > + Novo usuário**, informe login, nome e **e-mail**. A pessoa abre o sistema, toca em **"Criar minha senha (primeiro acesso)"**, confirma o usuário e o e-mail e **escolhe a própria senha**. O sistema mostra uma mensagem pronta para você enviar.
- Se preferir, escolha **"Eu defino a senha agora"** e a pessoa já entra direto.
- **Esqueceu a senha?** Em **Nova senha**, o MASTER libera um novo primeiro acesso (a pessoa cria outra) ou define uma senha na hora.
- Regra: mínimo de 6 caracteres, com indicador de força (fraca, boa, forte). Senhas óbvias como "123456" são recusadas.
- Segurança: 5 erros seguidos bloqueiam por 15 minutos, inclusive no primeiro acesso. A senha do MASTER nunca é criada pela web, só pelo menu da planilha.

## Uso
- **MASTER** entra e usa o painel completo, exatamente como antes (importar, corrigir, imprimir).
- Botão **Compartilhar / Administração** (topo):
  - *Compartilhar relatórios*: escolhe abas, escolas, permissões (imprimir, exportar, CPF oculto, marca d'água), validade e com quem (usuários escolhidos, todos, ou código de acesso).
  - *Usuários*: cria, bloqueia, redefine senha.
  - *Auditoria*: quem entrou e o que abriu.
- Depois de importar dados novos, use **Atualizar dados** no compartilhamento para republicar.

## Segurança
- Senhas: só hash com sal. Bloqueio de 15 min após 5 erros. Sessão de 6 h.
- Usuários só leem a "cópia filtrada" do compartilhamento deles; o banco completo só o MASTER lê.
- Impressão/exportação/CPF são controles de interface: impedem o uso normal, mas quem vê dados na tela pode fotografá-los. O que não deve sair, não compartilhe.
- Dados ficam na pasta **PainelCenso_Dados** do Drive do dono. Não compartilhe essa pasta.

## Novidades desta versão
- **Login com fundo e três acessos**: MASTER, Usuário e Código. O MASTER só entra pela aba MASTER (conta de outro perfil é recusada). Tem mostrar/ocultar senha, aviso de Caps Lock e "lembrar usuário".
- **Celular**: menu lateral vira gaveta (botão ☰), barra de navegação inferior com as abas principais, topo compacto, botões e campos maiores (sem zoom automático do iPhone), janelas de administração em tela cheia.
- **Listas no celular**: Alunos, Profissionais, Turmas, Transporte e Verificação de Matrículas podem ser vistas como **cartões** (um por registro, com o nome de cada campo) ou como tabela. A escolha fica salva no aparelho.
- **Painel BI** (primeira aba): 8 indicadores, gráficos clicáveis que filtram uns aos outros (etapa, sexo, cor/raça, inclusão, idade, distorção por ano, ranking de escolas), seletores, "Leitura rápida" em linguagem simples, botão **i** explicando cada gráfico, guia "Como ler este painel" e impressão/PDF. Os números usam as mesmas regras das outras abas.
- O Painel BI aparece na lista de abas do compartilhamento: o MASTER pode liberar só ele para gestores e diretores.

## Nome e identidade (uso em várias redes)
- O sistema se chama **Painel de Matrículas**. Cada rede usa a sua própria planilha/implantação.
- Em **Compartilhar / Administração > Identidade da rede**, o MASTER informa o nome da secretaria e a sigla do selo. Isso aparece no login, no topo, no rodapé e nos convites, sem mexer no código.
- O rodapé deixa claro que é um sistema de uso interno com dados do Educacenso importados pela própria rede (sem sugerir vínculo oficial com MEC/Inep).
- Para outra rede: faça uma cópia da planilha (Arquivo > Fazer uma cópia), rode **Painel do Censo > Instalar**, implante e preencha a Identidade. Os dados de cada rede ficam separados (Drive e planilha de cada uma).

## Um único link para todos
- O endereço do sistema é **um só para todas as pessoas**. Cada uma entra com o próprio usuário e senha e vê **somente o que o MASTER liberou para ela** (abas e escolas definidas no compartilhamento). Não precisa mandar um link diferente para cada usuário.
- Em **Compartilhar relatórios** e em **Usuários** há o quadro **Link único de acesso**, com **Copiar link** e **Enviar por WhatsApp**. Também serve para site, intranet e e-mail.

## Cadastrar muita gente sem trabalho
1. **Importar lista** (aba Usuários): cole uma pessoa por linha no formato `usuário ; nome ; e-mail` (pode colar direto do Excel). Todos são cadastrados de uma vez, sem senha, e a pessoa cria a própria no primeiro acesso. Dá para **já liberar todos em um compartilhamento**. Linhas com erro são listadas para você corrigir.
2. **Pedir acesso** (opcional): em **Identidade da rede**, ligue "Permitir que as pessoas peçam acesso pelo link". Na tela de login aparece "Não tenho usuário: pedir acesso". A pessoa preenche nome, e-mail, escola/função e escolhe a senha. Na aba **Solicitações**, o MASTER aprova com um clique, define o usuário e marca o que ela poderá ver. Nada é liberado sem aprovação.
- Para cada grupo de pessoas com acesso diferente (por exemplo, diretores de uma região), crie **um compartilhamento** com as escolas e abas daquele grupo e coloque as pessoas nele. Uma pessoa pode estar em mais de um e escolhe qual abrir.

## QR Code de acesso
- Em **Compartilhar relatórios** (e também em **Usuários**), o quadro **Link único de acesso** mostra o **QR Code** do endereço do sistema.
- **Baixar QR Code (imagem PNG)** salva a imagem pronta para imprimir ou enviar: o título **"Painel de Matrículas"** fica em cima (com o nome da secretaria logo abaixo, se estiver preenchido), o QR Code no centro e a instrução "Aponte a câmera do celular para acessar" embaixo.
- O QR Code é gerado dentro do próprio sistema, sem site externo. Ao apontar a câmera, a pessoa abre o mesmo link único e entra com o seu usuário e senha.
- Se o sistema ainda não foi implantado como Aplicativo da Web, o QR Code não aparece (não há endereço para codificar).

## Ícone do sistema (aba do navegador) com GitHub
Os ícones prontos estão na pasta **icone/**: `icone-512.png` (use este), `apple-touch-icon-180.png`, `favicon-32.png`, `favicon-16.png` e `favicon.ico`.

1. Entre em **github.com** (conta gratuita) e clique em **+ > New repository**. Nome sugerido: `painel-icones`. Marque **Public** e clique em **Create repository**.
2. Clique em **uploading an existing file**, arraste o `icone-512.png` (e, se quiser, o `favicon.ico`) e clique em **Commit changes**.
3. Clique no arquivo enviado e depois em **Raw** (ou **Download**). Copie o endereço da barra do navegador. Ele tem este formato:
   `https://raw.githubusercontent.com/SEU-USUARIO/painel-icones/main/icone-512.png`
4. No sistema: **Compartilhar / Administração > Identidade da rede > Ícone do sistema**, cole o link e clique em **Salvar identidade**. Recarregue a página (Ctrl + F5) para ver o ícone na aba.

Observações
- O link precisa ser **direto**, começar com `https://` e terminar em `.png` ou `.ico`. O sistema recusa outros formatos.
- Não é preciso editar o `Codigo.gs` nem o `Index.html`: o sistema lê o link salvo na Identidade e o aplica com `setFaviconUrl` ao abrir.
- O repositório é **público**: coloque nele apenas as imagens do ícone, nada de dados da rede.
- Se o link sair do ar ou for apagado, o navegador volta ao ícone padrão e **nada quebra**. O `Index.html` também leva um ícone embutido de reserva.
- Navegadores guardam o ícone em cache: se não mudar de imediato, feche e abra a aba de novo.
