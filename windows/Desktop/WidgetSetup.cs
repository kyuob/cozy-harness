using System;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using Microsoft.Win32;
using static Cozy.Text;

namespace Cozy;

sealed partial class Shell
{
    partial void WidgetSetup(StackPanel panel,bool hasWidgets)
    {
        var guide=new StackPanel();
        guide.Children.Add(Label(Pick("내 프로젝트에 맞게 설정하기","Set up your workspace"),17));
        guide.Children.Add(Label(Pick("1. 스킬 사본을 빈 폴더에 저장하세요.\n2. 같은 프로젝트를 연 에이전트에 저장한 폴더와 요청문을 전달하세요. 보고 싶은 지표와 자료 위치도 알려 주세요.\n3. 에이전트가 설정을 저장하면 여기서 새로고침하세요.",
            "1. Save a copy of the skill in an empty folder.\n2. Give the folder and copied request to your project agent. Specify the metrics and local data sources.\n3. Refresh here after the agent saves the configuration."),14,Muted));
        var buttons=Row();var feedback=Label("",14,Peach);
        buttons.Children.Add(ActionButton(Pick("스킬 사본 저장…","Save skill…"),()=>{
            var dialog=new OpenFolderDialog{Title=Pick("스킬 사본을 저장할 폴더","Choose a destination")};
            if(dialog.ShowDialog(this)!=true)return;
            var staging=Path.Combine(dialog.FolderName,".cozy-"+Guid.NewGuid());
            try {
                var root=Path.Combine(dialog.FolderName,"cozy-dashboard-builder");
                if(Directory.Exists(root))throw new IOException();
                foreach(var file in new[]{"SKILL.md","agents/openai.yaml","references/schema.json","references/layout.json","references/metrics.json"}){
                    var path=Path.Combine(staging,file);Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                    File.Copy(Path.Combine(AppContext.BaseDirectory,"assets","cozy-dashboard-builder",file),path,false);
                }
                Directory.Move(staging,root);
                feedback.Text=Pick("저장 위치  ","Saved in  ")+root;
            } catch(FileNotFoundException){feedback.Text=Pick("스킬을 찾지 못했어요. 앱을 다시 설치해 주세요.","Missing skill resources. Reinstall the app.");}
            catch {feedback.Text=Pick("같은 이름의 폴더가 없는 다른 위치를 선택하세요.","Choose another destination without an existing copy.");}
            finally{try{if(Directory.Exists(staging))Directory.Delete(staging,true);}catch(IOException){}catch(UnauthorizedAccessException){}}
        },true));
        buttons.Children.Add(ActionButton(Pick("요청문 복사","Copy request"),()=>{
            try{
                Clipboard.SetText(Pick("첨부한 cozy-dashboard-builder 스킬로 이 프로젝트에 위젯을 설정해 줘. 먼저 보여 줄 지표와 사용할 로컬 자료를 물어봐. 기존 설정을 보존하고 허용한 요약 데이터만 사용해 줘.",
                    "Use the attached cozy-dashboard-builder skill in this project. Ask which metrics and local summaries to use first. Preserve existing widgets and use only approved summary data."));
                feedback.Text=Pick("요청문을 복사했어요.","Request copied.");
            }catch{feedback.Text=Pick("클립보드를 다시 시도해 주세요.","Please retry the clipboard.");}
        }));
        guide.Children.Add(buttons);guide.Children.Add(feedback);
        if(hasWidgets)panel.Children.Add(new Expander{Header=Pick("위젯 추가 및 변경 방법","How to add or edit widgets"),Foreground=Peach,Content=Card(guide)});
        else panel.Children.Add(Card(guide));
        if(snapshot!=null)foreach(var x in snapshot.Items)if(x.Section=="customError")Line(x.Title,x.Value);
    }
}
