import { useState } from 'react';
import { Link } from 'react-router-dom';
import QRCodeStudio from '@/components/QRCodeStudio';
import HomeEverydayTool from '@/components/HomeEverydayTools';
export default function HomeEverydayTools() {
 
  return (
     <section className="section py-10 sm:py-14">
    
      <HomeEverydayTool/>
      <QRCodeStudio/>

     </section>
  );
}





