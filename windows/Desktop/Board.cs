using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Threading;
using Microsoft.Win32;
using static Cozy.Text;

namespace Cozy;

sealed partial class Shell
{
    sealed class Folder
    {
        public string Root{get;set;}="";
        public string? Monitor{get;set;}
        public Day[] History{get;set;}=[];
    }
    static readonly string BoardPath=Path.Combine(Server.Data,"folders.json");
    readonly StackPanel board=new(){Margin=new Thickness(26)};
    readonly DispatcherTimer refresh=new(){Interval=TimeSpan.FromMinutes(5)};
    ScrollViewer dashboard=null!;
    List<Folder> folders=[];
    Folder? current;
    Snapshot? snapshot;
    string section="overview";
    int days=7;
    int scan;
    bool loading;
    string? scanIssue;
    void SetupBoard(System.Windows.Forms.ContextMenuStrip menu)
    {
        var host=(DockPanel)Content;
        host.Children.Remove(stage);
        var stack=new Grid();
        stack.Children.Add(stage);
        dashboard=Scroll(board);dashboard.Visibility=Visibility.Collapsed;
        stack.Children.Add(dashboard);host.Children.Add(stack);
        tools.Children.Add(ActionButton(Pick("대시보드","Dashboard"),OpenBoard));
        menu.Items.Insert(1,new System.Windows.Forms.ToolStripMenuItem(Pick("대시보드","Dashboard"),null,(_,_)=>OpenBoard()));
        PreviewKeyDown+=(_,e)=>{if(e.Key==Key.D2 && Keyboard.Modifiers==ModifierKeys.Control){OpenBoard();e.Handled=true;}};
        refresh.Tick+=(_,_)=>{if(dashboard.IsVisible && !loading && current!=null)RefreshBoard();};
        Closed+=(_,_)=>refresh.Stop();
        try{
            if(File.Exists(BoardPath))folders=(JsonSerializer.Deserialize<List<Folder>>(File.ReadAllText(BoardPath))??[])
                .Where(f=>f!=null&&!string.IsNullOrEmpty(f.Root)&&f.History!=null).Take(32).ToList();
        } catch(Exception e)when(e is JsonException or IOException or UnauthorizedAccessException){folders=[];}
        current=folders.FirstOrDefault();
    }
    void SaveFolders()
    {
        try{
            Directory.CreateDirectory(Server.Data);
            File.WriteAllText(BoardPath+".new",JsonSerializer.Serialize(folders));File.Move(BoardPath+".new",BoardPath,true);
        }catch(Exception e)when(e is IOException or UnauthorizedAccessException){MessageBox.Show(Pick("목록을 저장하지 못했어요.","Unable to save your list."));}
    }
    void OpenBoard()
    {
        Restore();stage.Visibility=Visibility.Collapsed;dashboard.Visibility=Visibility.Visible;
        refresh.Start();RefreshBoard();
    }
    void AddFolder()
    {
        var dialog=new OpenFolderDialog{Title=Pick("신뢰하는 프로젝트 폴더 선택","Choose a trusted workspace")};
        if(dialog.ShowDialog(this)!=true)return;
        try{
            var fs=new Workspace(dialog.FolderName);
            var folder=folders.Find(x=>x.Root.Equals(fs.Root,StringComparison.OrdinalIgnoreCase));
            if(folder==null){
                if(folders.Count>=32){MessageBox.Show(Pick("최대 32개까지 등록할 수 있어요.","You can register up to 32 folders."));return;}
                folder=new Folder{Root=fs.Root};folders.Add(folder);SaveFolders();
            }
            current=folder;section="overview";RefreshBoard();
        }catch{MessageBox.Show(Pick("접근 가능한 로컬 프로젝트 하위 폴더를 선택하세요.","Choose an accessible local project folder."));}
    }
    void Forget()
    {
        if(current==null || MessageBox.Show(this,Pick("이 폴더의 목록 등록과 활동 기록을 지울까요? 원본 파일은 유지돼요.",
            "Remove this folder and its local history? Your project files will be kept."),Title,MessageBoxButton.YesNo)!=MessageBoxResult.Yes)return;
        folders.Remove(current);current=folders.FirstOrDefault();SaveFolders();RefreshBoard();
    }
    async void RefreshBoard()
    {
        var entry=current;var id=++scan;
        snapshot=null;scanIssue=null;loading=entry!=null;RenderBoard();
        if(entry==null)return;
        try {
            var result=await Task.Run(()=>Dashboard.Scan(entry.Root,entry.Monitor));
            if(closed||id!=scan)return;
            snapshot=result;
            if(!result.Partial){entry.History=Dashboard.History(entry.History,result.Totals);SaveFolders();}
        } catch {if(id==scan)scanIssue=Pick("폴더에 접근할 수 없어요. 위치를 다시 확인해 주세요.","Could not read the folder. Check the location.");}
        finally{if(!closed && id==scan){loading=false;RenderBoard();}}
    }
    void RenderBoard()
    {
        board.Children.Clear();
        var bar=new WrapPanel();
        if(current!=null){
            var locations=new ComboBox{ItemsSource=folders.Select(x=>x.Root).ToArray(),SelectedIndex=folders.IndexOf(current),
                Width=310,Margin=new Thickness(0,4,8,4),VerticalContentAlignment=VerticalAlignment.Center};
            locations.SelectionChanged+=(_,_)=>{if(locations.SelectedIndex>=0&&locations.SelectedIndex<folders.Count){
                current=folders[locations.SelectedIndex];RefreshBoard();}};
            bar.Children.Add(locations);
        }
        bar.Children.Add(ActionButton(Pick("폴더 추가","Add folder"),AddFolder,current==null));
        board.Children.Add(bar);
        if(current==null){
            var first=new StackPanel();
            first.Children.Add(Label(Pick("내 작업공간을 한눈에","Your workspace at a glance"),25));
            first.Children.Add(Label(Pick("신뢰하는 폴더를 선택하면 저장소, 작업 현황과 활동 기록을 볼 수 있어요. 데모에서도 등록한 실제 폴더를 읽어요. 위젯은 나중에 추가해도 돼요.",
                "Choose a trusted folder to see repository status and history. Even in demo mode, this reads the selected folder. Widgets are optional."),15,Muted));
            board.Children.Add(Card(first));return;
        }
        var reload=ActionButton(Pick("새로고침","Refresh"),RefreshBoard);reload.IsEnabled=!loading;bar.Children.Add(reload);
        bar.Children.Add(ActionButton(Pick("목록에서 제거","Remove"),Forget));
        var tabs=new WrapPanel{Margin=new Thickness(0,14,0,10)};
        var custom=snapshot?.Items.Any(x=>x.Section=="custom")==true;
        var groups=new Dictionary<string,string>{
            ["overview"]=Pick("한눈에 보기","Overview"),["work"]=Pick("작업 흐름","Workflow"),["git"]=Pick("저장소","Repositories"),
            ["projects"]=Pick("프로젝트","Projects"),["harness"]=Pick("하네스","Harness"),["services"]=Pick("서비스","Services"),
            ["history"]=Pick("활동 기록","History"),["custom"]=custom?Pick("내 위젯","My widgets"):Pick("위젯 초기 설정","Widget setup")};
        foreach(var (key,name) in groups)tabs.Children.Add(ActionButton(name,()=>{section=key;RenderBoard();dashboard.ScrollToTop();},key==section));
        board.Children.Add(tabs);
        board.Children.Add(Label(groups[section],23));
        if(section=="services"){
            var buttons=Row();
            buttons.Children.Add(ActionButton(Pick("JSON 보고서 연결","Choose JSON report"),()=>{
                var picker=new OpenFileDialog{Filter="JSON (*.json)|*.json"};
                if(picker.ShowDialog(this)==true){current.Monitor=picker.FileName;SaveFolders();RefreshBoard();}
            }));
            if(current.Monitor!=null)buttons.Children.Add(ActionButton(Pick("연결 해제","Disconnect"),()=>{
                current.Monitor=null;SaveFolders();RefreshBoard();
            }));
            board.Children.Add(buttons);
        }
        if(section=="custom")WidgetSetup(board,custom);
        if(snapshot==null){board.Children.Add(Label(scanIssue??Pick("로컬 기록을 읽는 중…","Reading local records…"),15,Muted));return;}
        if(snapshot.Partial)board.Children.Add(Label(Pick("일부 항목을 확인하지 못해 활동 기록에 저장하지 않았어요.","Some items were unavailable. This scan was not recorded."),14,Peach));
        if(section=="overview"){
            var totals=snapshot.Totals;
            var cards=new WrapPanel();
            foreach(var (name,n) in new[]{(groups["projects"],totals.Projects),(Pick("변경된 저장소","Changed repos"),totals.Changed),
              (Pick("진행 중","Active"),totals.Active),(Pick("완료한 목표","Goals done"),totals.Done)}){
                var col=new StackPanel{Width=132};col.Children.Add(Label(name,14,Muted));col.Children.Add(Label(n?.ToString()??"—",27,Peach));
                var card=Card(col);card.Margin=new Thickness(0,6,9,6);cards.Children.Add(card);
            }
            board.Children.Add(cards);
        }
        if(section=="history"){
            var filters=Row();
            foreach(int period in new[]{7,14,30})filters.Children.Add(ActionButton(period+Pick("일"," days"),()=>{days=period;RenderBoard();},period==days));
            board.Children.Add(filters);
            if(current.History.Length==0)board.Children.Add(Label(Pick("완전한 집계가 저장되면 표시돼요.","Complete scans appear here.")));
            foreach(var d in current.History.Where(d=>d.Date>DateTime.Today.AddDays(-days)).OrderByDescending(d=>d.Date))
                Line(d.Date.ToString("yyyy-MM-dd"),Pick($"프로젝트 {d.Projects}   변경 {d.Changed?.ToString()??"—"}   작업 {d.Active}   완료 {d.Done}",
                    $"{d.Projects} projects   {d.Changed?.ToString()??"—"} changed   {d.Active} active   {d.Done} done"));
            return;
        }
        var list=snapshot.Items.Where(x=>section=="overview"? x.Section is "custom" or "services" or "work" : x.Section==section).ToList();
        foreach(var item in list)Line(item.Title,item.Value);
        if(list.Count==0&&section!="custom")board.Children.Add(Label(Pick("표시할 항목이 없어요.","No items found."),14,Muted));
    }
    partial void WidgetSetup(StackPanel panel,bool hasWidgets);
    void Line(string name,string detail)
    {
        var row=new Grid{Margin=new Thickness(0,2,0,2)};
        row.ColumnDefinitions.Add(new ColumnDefinition());
        row.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(1.3,GridUnitType.Star)});
        row.Children.Add(Label(name));
        var value=Label(detail,14,Peach);Grid.SetColumn(value,1);row.Children.Add(value);
        board.Children.Add(new Border{BorderBrush=Panel,BorderThickness=new Thickness(0,0,0,1),Child=row});
    }
}
