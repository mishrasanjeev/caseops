/* SPDX-License-Identifier: Apache-2.0 */
package ai.caseops.compat;
import java.io.*;
import java.nio.*;
import java.nio.charset.*;
import java.util.*;

/** Complete central/local ZIP32 extent agreement; no selected-name filtering. */
final class ExpectedPublishedArchive {
    record Member(String name,int flags,int method,long crc,long compressed,long size,int localOffset,byte[] encodedName) {
        Member { encodedName=encodedName.clone(); }
        @Override public byte[] encodedName(){return encodedName.clone();}
    }
    private static void require(boolean ok,String code){if(!ok)throw new IllegalArgumentException(code);}
    private static int u2(byte[] b,int at){require(at>=0&&at<=b.length-2,"PUBLISHED_ZIP_U2_EXTENT");return (b[at]&255)|((b[at+1]&255)<<8);}
    private static long u4(byte[] b,int at){return (long)u2(b,at)|((long)u2(b,at+2)<<16);}
    private static int extent(long at,int n,int length){require(at>=0&&n>=0&&at<=length-n,"PUBLISHED_ZIP_EXTENT");return (int)at;}
    private static void extras(byte[] raw,int at,int size){int end=extent((long)at+size,0,raw.length);while(at<end){require(at<=end-4,"PUBLISHED_ZIP_EXTRA_EXTENT");int id=u2(raw,at),n=u2(raw,at+2);require(id!=1,"PUBLISHED_ZIP64_UNREVIEWED");at+=4;require(n<=end-at,"PUBLISHED_ZIP_EXTRA_EXTENT");at+=n;}require(at==end,"PUBLISHED_ZIP_EXTRA_EOF");}
    static List<Member> inspect(byte[] raw,ExpectedPublishedCompilerInput.Budget budget)throws IOException{
        require(raw!=null&&raw.length>=22&&raw.length<=192*1024*1024&&budget!=null,"PUBLISHED_ZIP_POLICY");budget.charge(0,0);int e=-1;
        for(int i=raw.length-22;i>=Math.max(0,raw.length-65557);i--){if(u4(raw,i)==0x06054b50L){e=i;break;}}
        require(e>=0&&e+22+u2(raw,e+20)==raw.length,"PUBLISHED_ZIP_EXACT_END");
        int count=u2(raw,e+10);long central=u4(raw,e+16),centralSize=u4(raw,e+12);
        require(u2(raw,e+4)==0&&u2(raw,e+6)==0&&u2(raw,e+8)==count,"PUBLISHED_ZIP_SINGLE_DISK");require(count>0&&count!=65535&&central!=0xffffffffL&&centralSize!=0xffffffffL,"PUBLISHED_ZIP64_UNREVIEWED");require(central+centralSize==e&&central>=4,"PUBLISHED_ZIP_CENTRAL_EXTENT");
        List<Member> all=new ArrayList<>();Set<String> names=new HashSet<>();int at=(int)central;
        for(int i=0;i<count;i++){
            budget.charge(0,1);require(at<=e-46&&u4(raw,at)==0x02014b50L,"PUBLISHED_ZIP_CENTRAL_MEMBER");int flags=u2(raw,at+8),method=u2(raw,at+10),n=u2(raw,at+28),extra=u2(raw,at+30),comment=u2(raw,at+32);long crc=u4(raw,at+16),compressed=u4(raw,at+20),size=u4(raw,at+24),offset=u4(raw,at+42),external=u4(raw,at+38);
            require((flags&~0x0808)==0&&(method==0||method==8)&&u2(raw,at+34)==0,"PUBLISHED_ZIP_MEMBER_ENCODING");require(compressed!=0xffffffffL&&size!=0xffffffffL&&offset!=0xffffffffL&&offset<central,"PUBLISHED_ZIP64_UNREVIEWED");require(n>0&&n<=4096&&at+46L+n+extra+comment<=e,"PUBLISHED_ZIP_CENTRAL_NAME_EXTENT");
            byte[] encoded=Arrays.copyOfRange(raw,at+46,at+46+n);String name=StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(encoded)).toString();ShadowCompatCore.validateEntryName(name);require(names.add(name),"PUBLISHED_ZIP_DUPLICATE_MEMBER");int kind=(int)(external>>>16)&0170000;require(kind==0||kind==(name.endsWith("/")?0040000:0100000),"PUBLISHED_ZIP_NONREGULAR_MEMBER");extras(raw,at+46+n,extra);all.add(new Member(name,flags,method,crc,compressed,size,(int)offset,encoded));at+=46+n+extra+comment;
        }
        require(at==e&&all.size()==count,"PUBLISHED_ZIP_COMPLETE_CENTRAL_INVENTORY");all.sort(Comparator.comparingInt(Member::localOffset));long next=0;
        for(int i=0;i<all.size();i++){
            budget.charge(0,0);Member m=all.get(i);int local=m.localOffset();require(local==next&&local<=central-30&&u4(raw,local)==0x04034b50L,"PUBLISHED_ZIP_CONTIGUOUS_LOCAL_HEADER");int n=u2(raw,local+26),extra=u2(raw,local+28);require(u2(raw,local+6)==m.flags()&&u2(raw,local+8)==m.method()&&n==m.encodedName().length,"PUBLISHED_ZIP_LOCAL_CENTRAL_IDENTITY");int data=extent(local+30L+n+extra,0,(int)central);require(Arrays.equals(Arrays.copyOfRange(raw,local+30,local+30+n),m.encodedName()),"PUBLISHED_ZIP_LOCAL_NAME_IDENTITY");extras(raw,local+30+n,extra);long payloadEnd=(long)data+m.compressed();require(payloadEnd<=central,"PUBLISHED_ZIP_COMPRESSED_EXTENT");long expectedNext=i+1<all.size()?all.get(i+1).localOffset():central;
            if((m.flags()&8)==0){require(u4(raw,local+14)==m.crc()&&u4(raw,local+18)==m.compressed()&&u4(raw,local+22)==m.size()&&payloadEnd==expectedNext,"PUBLISHED_ZIP_EXACT_LOCAL_EXTENT");}
            else {
                long gap=expectedNext-payloadEnd;require(gap==12||gap==16,"PUBLISHED_ZIP_DATA_DESCRIPTOR_EXTENT");int dd=extent(payloadEnd,(int)gap,raw.length);if(gap==16){require(u4(raw,dd)==0x08074b50L,"PUBLISHED_ZIP_DATA_DESCRIPTOR_MAGIC");dd+=4;}
                require(u4(raw,dd)==m.crc()&&u4(raw,dd+4)==m.compressed()&&u4(raw,dd+8)==m.size(),"PUBLISHED_ZIP_DATA_DESCRIPTOR_IDENTITY");
                require((u4(raw,local+14)==0||u4(raw,local+14)==m.crc())&&(u4(raw,local+18)==0||u4(raw,local+18)==m.compressed())&&(u4(raw,local+22)==0||u4(raw,local+22)==m.size()),"PUBLISHED_ZIP_DEFERRED_LOCAL_IDENTITY");
            }
            next=expectedNext;
        }
        require(next==central,"PUBLISHED_ZIP_COMPLETE_PHYSICAL_EXTENT");return List.copyOf(all);
    }
}
